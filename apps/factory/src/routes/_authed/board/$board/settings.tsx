// Settings opens as a large popup over the page that opened it: the section nav on the left, a
// header with the breadcrumb and a close button, then the chosen section. Esc, the close button
// or a press on the backdrop goes back to that page.
// After t3code@cba2f06 apps/web/src/routes/_chat.settings.tsx and
// apps/web/src/components/AppRouteModal.tsx (route modal, nav beside the content, readable width).
import { AppModal, AppModalClose } from "@birdwatch/factory-ui/src/components/app-modal";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "@birdwatch/factory-ui/src/vendor/t3code/components/WorkspacePageContainer";
import {
  createFileRoute,
  Link,
  Outlet,
  useLocation,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { useState } from "react";

import { Page } from "~/components/page";
import { q, throwRouteError, useMe } from "~/data/queries";
import { SettingsNav, settingsSectionFor } from "~/features/settings/settings-nav";

export const Route = createFileRoute("/_authed/board/$board/settings")({
  loader: async ({ context: { queryClient } }) => {
    try {
      await queryClient.ensureQueryData(q.me());
    } catch (error) {
      throwRouteError(error);
    }
  },
  component: SettingsLayout,
});

function SettingsLayout() {
  const { board } = Route.useParams();
  const me = useMe();
  const router = useRouter();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const section = settingsSectionFor(pathname);
  // The history entry Settings opened on. Closing steps back to the entry before it.
  const [openedAt] = useState(() => router.history.location.state.__TSR_index);
  // The path Settings was closed on. A move to another section reopens it.
  const [closedOn, setClosedOn] = useState<string | null>(null);

  const goBack = () => {
    const current = router.history.location.state.__TSR_index;
    const start = Math.min(openedAt, current);
    if (start > 0) router.history.go(-(current - start + 1));
    else void navigate({ to: "/board/$board", params: { board } });
  };

  return (
    <>
      <Page
        crumbs={[
          { key: "board", label: board, link: <Link params={{ board }} to="/board/$board" /> },
          { key: "settings", label: "Settings" },
        ]}
      >
        {null}
      </Page>
      <AppModal
        label="Settings"
        onOpenChange={(open) => {
          if (!open) setClosedOn(pathname);
        }}
        onOpenChangeComplete={(open) => {
          if (!open) goBack();
        }}
        open={closedOn !== pathname}
        size="content"
      >
        <div className="relative flex min-h-0 flex-1">
          <SettingsNav board={board} owner={me.role === "owner"} />
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <header className="flex h-12 shrink-0 items-center gap-3 border-b ps-5 pe-2">
              <WorkspaceBreadcrumb ariaLabel="Settings breadcrumb" className="flex-1">
                {section ? (
                  <>
                    <WorkspaceBreadcrumbItem>
                      <WorkspaceBreadcrumbText>Settings</WorkspaceBreadcrumbText>
                    </WorkspaceBreadcrumbItem>
                    <WorkspaceBreadcrumbSeparator />
                  </>
                ) : null}
                <WorkspaceBreadcrumbItem current>
                  <h1 className="min-w-0 font-semibold text-sm">
                    <WorkspaceBreadcrumbText>
                      {section?.label ?? "Settings"}
                    </WorkspaceBreadcrumbText>
                  </h1>
                </WorkspaceBreadcrumbItem>
              </WorkspaceBreadcrumb>
              <div className="ms-auto flex shrink-0 items-center gap-1">
                <AppModalClose />
              </div>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain">
              {/* After t3code@cba2f06 apps/web/src/components/WorkspacePageContainer.tsx and components/settings/settingsLayout.tsx. */}
              <WorkspacePageContainer className="gap-6 p-8 sm:px-8" width="readable">
                <Outlet />
              </WorkspacePageContainer>
            </div>
          </div>
        </div>
      </AppModal>
    </>
  );
}
