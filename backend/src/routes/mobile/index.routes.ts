import { Router } from "express";
import mobileProfileRoutes from "./profile/profile.routes.js";

const router = Router();

router.use("/profile", mobileProfileRoutes);

export default router;