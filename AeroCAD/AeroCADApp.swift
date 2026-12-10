import SwiftUI

@main
struct AeroCADApp: App {
    @StateObject private var bridge = AeroCADBridge()

    var body: some Scene {
        WindowGroup {
            ContentView(bridge: bridge)
                .preferredColorScheme(.dark)
                .onOpenURL { url in
                    bridge.enqueueIncomingFile(url: url)
                }
        }
    }
}

struct ContentView: View {
    @ObservedObject var bridge: AeroCADBridge

    var body: some View {
        ZStack {
            // Matches AERO-CAD #0b0f17 void background behind safe areas
            Color(red: 11/255, green: 15/255, blue: 23/255)
                .ignoresSafeArea()

            WebViewContainer(bridge: bridge)
                .ignoresSafeArea(.container, edges: .bottom)
        }
        .statusBarHidden(false)
    }
}
