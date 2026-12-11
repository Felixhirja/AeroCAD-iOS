import SwiftUI
import Combine
import WebKit
import UIKit
import UniformTypeIdentifiers

@MainActor
final class AeroCADBridge: ObservableObject {
    weak var webView: WKWebView?
    private var isPageLoaded = false
    private var pendingFileURLs: [URL] = []

    func markPageLoaded() {
        isPageLoaded = true
        flushPendingFiles()
    }

    func enqueueIncomingFile(url: URL) {
        pendingFileURLs.append(url)
        if isPageLoaded {
            flushPendingFiles()
        }
    }

    private func flushPendingFiles() {
        guard let webView else { return }
        let urls = pendingFileURLs
        pendingFileURLs.removeAll()

        for url in urls {
            importFileIntoWebView(url: url, webView: webView)
        }
    }

    private func importFileIntoWebView(url: URL, webView: WKWebView) {
        let accessed = url.startAccessingSecurityScopedResource()
        defer {
            if accessed { url.stopAccessingSecurityScopedResource() }
        }

        do {
            let data = try Data(contentsOf: url)
            let base64 = data.base64EncodedString()
            let filename = url.lastPathComponent
            let mimeType = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType
                ?? "application/octet-stream"

            webView.callAsyncJavaScript(
                "return await window.__aeroImportNativeFile(filename, mimeType, base64);",
                arguments: [
                    "filename": filename,
                    "mimeType": mimeType,
                    "base64": base64
                ],
                in: nil,
                in: .page
            ) { result in
                if case .failure(let error) = result {
                    print("[AERO-CAD] Native file import JS error: \(error)")
                }
            }
        } catch {
            print("[AERO-CAD] Failed to read incoming file \(url): \(error)")
        }
    }
}

/// Prevents WKUserContentController retain cycles.
final class WeakScriptMessageHandler: NSObject, WKScriptMessageHandler {
    weak var delegate: WKScriptMessageHandler?
    init(_ delegate: WKScriptMessageHandler) { self.delegate = delegate }

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        delegate?.userContentController(userContentController, didReceive: message)
    }
}

struct WebViewContainer: UIViewRepresentable {
    @ObservedObject var bridge: AeroCADBridge

    private static let bridgeScript = """
    (function () {
      // 1. Intercept Blob <a download> exports and route to native iOS Share / Files sheet
      const originalClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () {
        if (
          this.download &&
          this.href &&
          this.href.startsWith('blob:') &&
          window.webkit &&
          window.webkit.messageHandlers &&
          window.webkit.messageHandlers.aeroExport
        ) {
          const filename = this.download;
          fetch(this.href)
            .then((res) => res.blob())
            .then((blob) => {
              const reader = new FileReader();
              reader.onloadend = () => {
                const dataUrl = typeof reader.result === 'string' ? reader.result : '';
                const base64 = dataUrl.substring(dataUrl.indexOf(',') + 1);
                window.webkit.messageHandlers.aeroExport.postMessage({
                  filename: filename,
                  base64: base64
                });
              };
              reader.readAsDataURL(blob);
            })
            .catch((err) => console.error('[AERO-CAD] Export bridge error:', err));
          return;
        }
        return originalClick.apply(this, arguments);
      };

      // 2. Receive files opened via iOS Files / AirDrop and feed #fileInput directly
      window.__aeroImportNativeFile = async function (filename, mimeType, base64) {
        const res = await fetch(`data:${mimeType || 'application/octet-stream'};base64,${base64}`);
        const blob = await res.blob();
        const file = new File([blob], filename, { type: mimeType || 'application/octet-stream' });
        const dt = new DataTransfer();
        dt.items.add(file);

        const input = document.getElementById('fileInput');
        if (input) {
          input.files = dt.files;
          input.dispatchEvent(new Event('change', { bubbles: true }));
        }
      };
    })();
    """

    func makeCoordinator() -> Coordinator {
        Coordinator(bridge: bridge)
    }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.defaultWebpagePreferences.allowsContentJavaScript = true

        let contentController = WKUserContentController()
        contentController.addUserScript(
            WKUserScript(
                source: Self.bridgeScript,
                injectionTime: .atDocumentStart,
                forMainFrameOnly: true
            )
        )
        contentController.add(WeakScriptMessageHandler(context.coordinator), name: "aeroExport")
        config.userContentController = contentController

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = context.coordinator
        webView.isOpaque = false
        webView.backgroundColor = UIColor(red: 11/255, green: 15/255, blue: 23/255, alpha: 1)
        webView.scrollView.backgroundColor = webView.backgroundColor
        webView.scrollView.bounces = false
        webView.scrollView.isScrollEnabled = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        #if DEBUG
        if #available(iOS 16.4, *) {
            webView.isInspectable = true
        }
        #endif

        bridge.webView = webView
        loadBundledApp(into: webView)
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    private func loadBundledApp(into webView: WKWebView) {
        guard let htmlURL = Bundle.main.url(forResource: "index", withExtension: "html"),
              let html = try? String(contentsOf: htmlURL, encoding: .utf8) else {
            webView.loadHTMLString(
                "<body style='background:#0b0f17;color:#f87171;font-family:monospace;padding:24px'>Missing Resources/index.html in app bundle.</body>",
                baseURL: nil
            )
            return
        }

        // HTTPS baseURL avoids file:// CORS restrictions on ES module importmaps
        webView.loadHTMLString(html, baseURL: URL(string: "https://aerocad.local/"))
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
        private let bridge: AeroCADBridge

        init(bridge: AeroCADBridge) {
            self.bridge = bridge
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            Task { @MainActor in
                bridge.markPageLoaded()
            }
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            // Auto-recover if iOS reclaims GPU memory on a large 3D model
            if let htmlURL = Bundle.main.url(forResource: "index", withExtension: "html"),
               let html = try? String(contentsOf: htmlURL, encoding: .utf8) {
                webView.loadHTMLString(html, baseURL: URL(string: "https://aerocad.local/"))
            }
        }

        func userContentController(
            _ userContentController: WKUserContentController,
            didReceive message: WKScriptMessage
        ) {
            guard message.name == "aeroExport",
                  let body = message.body as? [String: Any],
                  let filename = body["filename"] as? String,
                  let base64 = body["base64"] as? String,
                  let fileData = Data(base64Encoded: base64) else {
                return
            }

            let tempURL = FileManager.default.temporaryDirectory
                .appendingPathComponent(filename)

            do {
                try fileData.write(to: tempURL, options: .atomic)
                DispatchQueue.main.async {
                    self.presentShareSheet(for: tempURL)
                }
            } catch {
                print("[AERO-CAD] Failed to stage export file: \(error)")
            }
        }

        @MainActor
        private func presentShareSheet(for fileURL: URL) {
            let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            guard let rootVC = scenes.flatMap(\.windows).first(where: \.isKeyWindow)?.rootViewController else {
                return
            }

            var topVC = rootVC
            while let presented = topVC.presentedViewController {
                topVC = presented
            }

            let activityVC = UIActivityViewController(
                activityItems: [fileURL],
                applicationActivities: nil
            )

            // Required on iPadOS to prevent popover presentation crash
            if let popover = activityVC.popoverPresentationController {
                popover.sourceView = topVC.view
                popover.sourceRect = CGRect(
                    x: topVC.view.bounds.midX,
                    y: topVC.view.bounds.midY,
                    width: 0,
                    height: 0
                )
                popover.permittedArrowDirections = []
            }

            topVC.present(activityVC, animated: true)
        }
    }
}
