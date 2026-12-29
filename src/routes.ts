import { lazyPage } from "./pages/lazyPage";
import type { AppRoute } from "./types/routing";

// Each page is a file of its own (`_app/page-<name>.<hash>.js`): the first visit loads only the page asked for.
const Home = lazyPage("home", () => import(/* webpackChunkName: "page-home" */ "./pages/home/Home"));
const About = lazyPage("about", () => import(/* webpackChunkName: "page-about" */ "./pages/about/About"));
const NotFound = lazyPage(
    "not-found",
    () => import(/* webpackChunkName: "page-not-found" */ "./pages/not-found/NotFound")
);
const LoginPage = lazyPage("login", () => import(/* webpackChunkName: "page-login" */ "./pages/login/LoginPage"));
const ForgotPasswordPage = lazyPage(
    "forgot-password",
    () => import(/* webpackChunkName: "page-forgot-password" */ "./pages/forgot-password/ForgotPasswordPage")
);
const ResetPasswordPage = lazyPage(
    "reset-password",
    () => import(/* webpackChunkName: "page-reset-password" */ "./pages/reset-password/ResetPasswordPage")
);
const RegisterPage = lazyPage(
    "register",
    () => import(/* webpackChunkName: "page-register" */ "./pages/register/RegisterPage")
);
const VerifyEmailPage = lazyPage(
    "verify-email",
    () => import(/* webpackChunkName: "page-verify-email" */ "./pages/verify-email/VerifyEmailPage")
);
const ChangePasswordPage = lazyPage(
    "change-password",
    () => import(/* webpackChunkName: "page-change-password" */ "./pages/change-password/ChangePasswordPage")
);
const DevicesPage = lazyPage(
    "devices",
    () => import(/* webpackChunkName: "page-devices" */ "./pages/devices/DevicesPage")
);

export const routes: AppRoute[] = [
    { path: "/", component: Home },
    { path: "/auth/login", title: "Login", component: LoginPage },
    { path: "/auth/forgot-password", title: "Forgot password", component: ForgotPasswordPage },
    // The backend's reset email links here (APP_BASE_URL/reset-password?token=…): keep this exact path.
    { path: "/reset-password", title: "Set a new password", component: ResetPasswordPage, noStore: true },
    { path: "/auth/register", title: "Create an account", component: RegisterPage },
    // The backend's verification email links here (APP_BASE_URL/verify-email?token=…): keep this exact path.
    { path: "/verify-email", title: "Verify your email", component: VerifyEmailPage, noStore: true },
    { path: "/account/password", title: "Change password", component: ChangePasswordPage, protected: true },
    { path: "/account/devices", title: "Signed-in devices", component: DevicesPage, protected: true },
    { path: "/about", title: "About", component: About },
    { path: "*", title: "Page not found", component: NotFound },
];
