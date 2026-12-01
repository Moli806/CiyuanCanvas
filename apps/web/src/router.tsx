import { useEffect } from "react";
import { PluginPageView } from "@infinite-canvas/workbench/components/plugins/plugin-contributions";
import { createBrowserRouter, Navigate, Outlet, useLocation, useNavigate } from "react-router-dom";

import UserLayout from "@infinite-canvas/workbench/layouts/user-layout";
import AssetsPage from "@infinite-canvas/workbench/pages/assets";
import CanvasPage from "@infinite-canvas/workbench/pages/canvas";
import CanvasProjectPage from "@infinite-canvas/workbench/pages/canvas/project";
import CreatePage from "@infinite-canvas/workbench/pages/create";
import CreateHistoryPage from "@infinite-canvas/workbench/pages/create/history";
import HomePage from "@infinite-canvas/workbench/pages/home";
import NotFound from "@infinite-canvas/workbench/pages/not-found";
import PromptsPage from "@infinite-canvas/workbench/pages/prompts";
import { useConfigStore } from "@infinite-canvas/workbench/stores/use-config-store";

function LegacyCreateRedirect({ mode }: { mode: "image" | "video" }) {
    const location = useLocation();
    const params = new URLSearchParams(location.search);
    params.set("mode", mode);
    return <Navigate to={`/create?${params.toString()}`} replace />;
}

function ConfigRedirect() {
    const navigate = useNavigate();
    useEffect(() => {
        useConfigStore.getState().openConfigDialog(false);
        navigate("/", { replace: true });
    }, [navigate]);
    return null;
}

export const router = createBrowserRouter([
    {
        element: (
            <UserLayout>
                <Outlet />
            </UserLayout>
        ),
        children: [
            { path: "/extensions/:pageId", element: <PluginPageView /> },
            { path: "/", element: <HomePage /> },
            { path: "/image", element: <LegacyCreateRedirect mode="image" /> },
            { path: "/video", element: <LegacyCreateRedirect mode="video" /> },
            { path: "/config", element: <ConfigRedirect /> },
            { path: "/create/history", element: <CreateHistoryPage /> },
            { path: "/create", element: <CreatePage /> },
            { path: "/assets", element: <AssetsPage /> },
            { path: "/prompts", element: <PromptsPage /> },
            { path: "/canvas", element: <CanvasPage /> },
            { path: "/canvas/:id", element: <CanvasProjectPage /> },
            { path: "*", element: <NotFound /> },
        ],
    },
], { basename: import.meta.env.BASE_URL.replace(/\/$/, "") || "/" });
