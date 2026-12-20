import {createRouter, createWebHashHistory} from "vue-router";

import {useSession} from "./composables/useSession";
import {ADMIN_ACCESS_NOTICE, COGNITO_GROUPS} from "./constants";
import AdminView from "./views/AdminView.vue";
import CommandsView from "./views/CommandsView.vue";
import DeviceDashboard from "./views/DeviceDashboard.vue";
import LoginView from "./views/LoginView.vue";
import RegisterView from "./views/RegisterView.vue";
import StatisticsView from "./views/StatisticsView.vue";

const {session} = useSession();

export const router = createRouter({
    history: createWebHashHistory(),
    routes: [
        {path: "/login", name: "login", component: LoginView},
        {path: "/register", name: "register", component: RegisterView},
        {path: "/", name: "device", component: DeviceDashboard},
        {path: "/comandi", name: "commands", component: CommandsView},
        {path: "/statistiche", name: "statistics", component: StatisticsView},
        {path: "/admin", name: "admin", component: AdminView},
        {path: "/:pathMatch(.*)*", redirect: "/"},
    ],
});

router.beforeEach((to) => {
    if (to.name === "login" || to.name === "register") {
        return true;
    }
    const current = session.value;
    if (current === null) {
        return {path: "/login"};
    }
    if (to.name === "admin" && !current.user.groups.includes(COGNITO_GROUPS.admins)) {
        return {path: "/", query: {notice: ADMIN_ACCESS_NOTICE}};
    }
    return true;
});
