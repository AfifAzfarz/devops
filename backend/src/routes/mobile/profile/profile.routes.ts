import { NextFunction, Response, Router } from "express";
import { authenticate } from "../../../middleware/auth.js";
import { RequestWithUser } from "../../../types/index.js";
import ProfileService from "./profile.service.js";
import profileRoutes from "../../profile.routes.js";

const router = Router();

router.get("/", authenticate, async (req: RequestWithUser, res: Response, next: NextFunction) => {
  try {
    const profile = await ProfileService.getProfile(req.user!.id);
    res.status(200).json({
      success: true,
      data: profile,
      message: "Profile fetched successfully",
    });
  } catch (error) {
    next(error);
  }
});

router.put("/", profileRoutes);

export default router;