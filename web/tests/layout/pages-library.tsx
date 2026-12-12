import "../../app/globals.css";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";

import { CurrentBoardProvider } from "@/components/current-board-context";
import { GlobalAiPanelProvider } from "@/components/global-ai-panel-context";
import { MainContent } from "@/components/main-content";
import { NavigationSidebar } from "@/components/navigation-sidebar";
import { PageEditorBridgeProvider } from "@/components/page-editor-bridge-context";
import { SidebarProvider } from "@/components/sidebar-context";
import { Toaster } from "@/components/ui/sonner";
import { ConfigOverridesProvider } from "@/hooks/use-config-overrides";
import { ThemeProvider } from "@/hooks/use-theme";
import i18n from "@/i18n/i18next";

import PagesLayout from "../../app/routes/pages";
import PagesPage from "../../app/routes/pages._index";
import EditPage from "../../app/routes/pages.edit.$id";
import NewPage from "../../app/routes/pages.new";

// The Pages section as the app routes it (X-10, X-15): the real library, the
// real editor route and the layout route that stays mounted between them, so
// the spec sees Back from the editor and the tab title as a reader does. The
// spec supplies every hub response through Playwright routes.
const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
localStorage.setItem("theme", "light");
localStorage.setItem("fiestaboard_current_board", "kitchen-board");

function Shell() {
  return (
    <SidebarProvider>
      <NavigationSidebar />
      <MainContent>
        <Outlet />
      </MainContent>
      <Toaster />
    </SidebarProvider>
  );
}

const router = createMemoryRouter(
  [
    {
      element: <Shell />,
      children: [
        {
          path: "/pages",
          element: <PagesLayout />,
          children: [
            { index: true, element: <PagesPage /> },
            { path: "edit/:id", element: <EditPage /> },
            { path: "new", element: <NewPage /> },
          ],
        },
      ],
    },
  ],
  { initialEntries: [new URLSearchParams(window.location.search).get("path") ?? "/pages"] },
);

createRoot(document.getElementById("root")!).render(
  <I18nextProvider i18n={i18n}>
    <QueryClientProvider client={client}>
      <ConfigOverridesProvider>
        <ThemeProvider defaultTheme="light">
          <CurrentBoardProvider>
            <PageEditorBridgeProvider>
              <GlobalAiPanelProvider>
                <RouterProvider router={router} />
              </GlobalAiPanelProvider>
            </PageEditorBridgeProvider>
          </CurrentBoardProvider>
        </ThemeProvider>
      </ConfigOverridesProvider>
    </QueryClientProvider>
  </I18nextProvider>,
);
