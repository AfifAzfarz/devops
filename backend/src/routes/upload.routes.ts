import { Router, Response, NextFunction } from "express";
import multer from "multer";
import path from "path";
import fs from "fs";
import { authenticate } from "../middleware/auth.js";
import { requirePermission } from "../middleware/rbac.js";
import { RequestWithUser } from "../types/index.js";
import { NotFoundError, AppError } from "../lib/errors.js";

const router = Router();

// Ensure uploads directory exists
const uploadsDir = path.resolve(process.cwd(), "uploads");

// Helper to prevent path traversal
function safePath(userPath: string): string {
  const resolved = path.resolve(uploadsDir, userPath);
  if (!resolved.startsWith(uploadsDir + path.sep) && resolved !== uploadsDir) {
    throw new AppError(400, "Invalid file path");
  }
  return resolved;
}
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

// Configure multer storage
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    // Create project-specific directory
    const projectId = req.body.projectId || "general";
    const projectDir = path.join(uploadsDir, `project-${projectId}`);
    if (!fs.existsSync(projectDir)) {
      fs.mkdirSync(projectDir, { recursive: true });
    }
    cb(null, projectDir);
  },
  filename: (req, file, cb) => {
    // Generate unique filename with timestamp
    const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1E9)}`;
    const ext = path.extname(file.originalname);
    cb(null, `${uniqueSuffix}${ext}`);
  },
});

// File filter - accept all files
const fileFilter = (req: any, file: Express.Multer.File, cb: multer.FileFilterCallback) => {
  cb(null, true);
};

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 50 * 1024 * 1024, // 50MB limit
  },
});

// ── Quotation attachments ───────────────────────────────────────────────────
// Requisition pre-quotes and proposal files. Stricter than the generic upload:
// PDF/image/Word only, 10MB, stored in a dedicated folder that the AI analysis
// can read safely.

const quotationDir = path.join(uploadsDir, "quotations");
if (!fs.existsSync(quotationDir)) fs.mkdirSync(quotationDir, { recursive: true });

const QUOTATION_MIME = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);
const QUOTATION_EXT = new Set([".pdf", ".png", ".jpg", ".jpeg", ".webp", ".doc", ".docx"]);

const quotationUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, quotationDir),
    filename: (_req, file, cb) => {
      const extension = path.extname(file.originalname).toLowerCase();
      cb(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}${extension}`);
    },
  }),
  fileFilter: (_req, file, cb) => {
    const extension = path.extname(file.originalname).toLowerCase();
    if (!QUOTATION_MIME.has(file.mimetype) || !QUOTATION_EXT.has(extension)) {
      cb(new AppError(400, "Only PDF, image or Word documents are allowed."));
      return;
    }
    cb(null, true);
  },
  limits: { fileSize: 10 * 1024 * 1024, files: 5 },
});

// POST /api/upload/quotation - upload quotation/proposal attachments
router.post(
  "/quotation",
  authenticate,
  quotationUpload.array("files", 5),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const files = (req.files as Express.Multer.File[] | undefined) ?? [];
      if (files.length === 0) {
        return res.status(400).json({ success: false, error: "No files uploaded" });
      }

      res.status(201).json({
        success: true,
        data: files.map((file) => ({
          name: file.originalname,
          size: file.size,
          mimeType: file.mimetype,
          path: file.path,
          url: `/api/upload/file/quotations/${file.filename}`,
        })),
        message: `${files.length} file(s) uploaded`,
      });
    } catch (error) {
      next(error);
    }
  }
);

// POST /api/upload - Upload files
router.post(
  "/",
  authenticate,
  upload.array("files", 10), // Max 10 files at once
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const files = req.files as Express.Multer.File[];
      const projectId = req.body.projectId;

      if (!files || files.length === 0) {
        return res.status(400).json({
          success: false,
          message: "No files uploaded",
        });
      }

      const uploadedFiles = files.map((file) => ({
        id: `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
        originalName: file.originalname,
        fileName: file.filename,
        mimeType: file.mimetype,
        size: file.size,
        path: file.path,
        url: `/api/upload/file/project-${projectId}/${file.filename}`,
      }));

      res.status(201).json({
        success: true,
        data: uploadedFiles,
        message: `${files.length} file(s) uploaded successfully`,
      });
    } catch (error) {
      next(error);
    }
  }
);

// ── Project logo ─────────────────────────────────────────────────────────────
// Single image per upload, image-only allowlist. Served through the existing
// authenticated /file/... route; project cards are a staff-only surface.

const projectLogoDir = path.join(uploadsDir, "project-logos");
if (!fs.existsSync(projectLogoDir)) fs.mkdirSync(projectLogoDir, { recursive: true });

const LOGO_EXT = new Set([".png", ".jpg", ".jpeg", ".webp", ".svg"]);
const LOGO_MIME = new Set(["image/png", "image/jpeg", "image/webp", "image/svg+xml"]);
const logoUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, projectLogoDir),
    filename: (_req, file, cb) =>
      cb(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}${path.extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!LOGO_MIME.has(file.mimetype) || !LOGO_EXT.has(path.extname(file.originalname).toLowerCase())) {
      cb(new AppError(400, "Logo must be a PNG, JPG, WebP or SVG image"));
      return;
    }
    cb(null, true);
  },
});

// POST /api/upload/project-logo — upload one project image; returns its URL.
router.post(
  "/project-logo",
  authenticate,
  logoUpload.single("logo"),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const file = req.file as Express.Multer.File | undefined;
      if (!file) throw new AppError(400, "No logo file provided");
      res.status(201).json({
        success: true,
        data: {
          name: file.originalname,
          size: file.size,
          mimeType: file.mimetype,
          url: `/api/upload/file/project-logos/${file.filename}`,
        },
        message: "Logo uploaded",
      });
    } catch (error) {
      next(error);
    }
  }
);

// GET /api/upload/file/:projectPath/:filename - Serve uploaded file
router.get(
  "/file/:projectPath/:filename",
  authenticate,
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const { projectPath, filename } = req.params;
      const filePath = safePath(path.join(projectPath, filename));

      if (!fs.existsSync(filePath)) {
        throw new NotFoundError("File not found");
      }

      // Get file stats for content type
      const stat = fs.statSync(filePath);
      const ext = path.extname(filename).toLowerCase();

      // Map common extensions to MIME types
      const mimeTypes: Record<string, string> = {
        '.pdf': 'application/pdf',
        '.doc': 'application/msword',
        '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        '.xls': 'application/vnd.ms-excel',
        '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        '.ppt': 'application/vnd.ms-powerpoint',
        '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        '.txt': 'text/plain',
        '.md': 'text/markdown',
        '.json': 'application/json',
        '.xml': 'application/xml',
        '.csv': 'text/csv',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.gif': 'image/gif',
        '.svg': 'image/svg+xml',
        '.zip': 'application/zip',
        '.rar': 'application/x-rar-compressed',
      };

      const contentType = mimeTypes[ext] || 'application/octet-stream';

      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Length', stat.size);
      res.setHeader('Content-Disposition', `inline; filename="${path.basename(filename)}"`);

      const readStream = fs.createReadStream(filePath);
      readStream.pipe(res);
    } catch (error) {
      next(error);
    }
  }
);

// DELETE /api/upload/file/:projectPath/:filename - Delete uploaded file
router.delete(
  "/file/:projectPath/:filename",
  authenticate,
  requirePermission("admin.settings.manage"),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const { projectPath, filename } = req.params;
      const filePath = safePath(path.join(projectPath, filename));

      if (!fs.existsSync(filePath)) {
        throw new NotFoundError("File not found");
      }

      fs.unlinkSync(filePath);

      res.status(204).send();
    } catch (error) {
      next(error);
    }
  }
);

export default router;
