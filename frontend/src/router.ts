import {createRouter, createWebHashHistory} from "vue-router";

import AdminView from "./views/AdminView.vue";
import CommandsView from "./views/CommandsView.vue";
import DeviceDashboard from "./views/DeviceDashboard.vue";
import StatisticsView from "./views/StatisticsView.vue";

export const router = createRouter({
    history: createWebHashHistory(),
    routes: [
        {path: "/", name: "device", component: DeviceDashboard},
        {path: "/comandi", name: "commands", component: CommandsView},
        {path: "/statistiche", name: "statistics", component: StatisticsView},
        {path: "/admin", name: "admin", component: AdminView},
        {path: "/:pathMatch(.*)*", redirect: "/"},
    ],
});
