import Home from "./pages/home/Home";
import About from "./pages/about/About";
import NotFound from "./pages/not-found/NotFound";
import LoginPage from "./pages/login/LoginPage";
import ForgotPasswordPage from "./pages/forgot-password/ForgotPasswordPage";
import ResetPasswordPage from "./pages/reset-password/ResetPasswordPage";
import RegisterPage from "./pages/register/RegisterPage";
import VerifyEmailPage from "./pages/verify-email/VerifyEmailPage";
import ChangePasswordPage from "./pages/change-password/ChangePasswordPage";
import DevicesPage from "./pages/devices/DevicesPage";
import type { AppRoute } from "./types/routing";

export const routes: AppRoute[] = [
    { path: "/", component: Home },
    { path: "/auth/login", component: LoginPage },
    { path: "/auth/forgot-password", component: ForgotPasswordPage },
    // The backend's reset email links here (APP_BASE_URL/reset-password?token=…): keep this exact path.
    { path: "/reset-password", component: ResetPasswordPage, noStore: true },
    { path: "/auth/register", component: RegisterPage },
    // The backend's verification email links here (APP_BASE_URL/verify-email?token=…): keep this exact path.
    { path: "/verify-email", component: VerifyEmailPage, noStore: true },
    { path: "/account/password", component: ChangePasswordPage, protected: true },
    { path: "/account/devices", component: DevicesPage, protected: true },
    { path: "/about", component: About },
    { path: "*", component: NotFound },
];
