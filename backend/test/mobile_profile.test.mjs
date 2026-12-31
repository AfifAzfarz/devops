import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import express from "express";
import jwt from "jsonwebtoken";

process.env.JWT_SECRET = randomBytes(32).toString("hex");
const { default: prisma } = await import("../src/config/database.ts");
const { default: profileRoutes } = await import("../src/routes/mobile/profile/profile.routes.ts");

const user = {
  id: 1,
  name: "Example User",
  email: "user@example.com",
  emailVerifiedAt: new Date("2025-01-01T00:00:00Z"),
  isActive: true,
  createdAt: new Date(),
  updatedAt: new Date(),
  departmentId: null,
  directManagerId: null,
};

prisma.user.findUnique = async ({ where }) => where.id === user.id ? { ...user } : null;
prisma.user.findFirst = async ({ where }) =>
  where.email === "taken@example.com" ? { id: 2 } : null;
prisma.user.update = async ({ where, data }) => {
  assert.equal(where.id, user.id);
  Object.assign(user, data);
  return { ...user };
};
prisma.modelHasRole.findMany = async () => [];
prisma.modelHasPermission.findMany = async () => [];
prisma.teamMember.findMany = async () => [];

const app = express();
app.use(express.json());
app.use("/api/mobile/profile", profileRoutes);
app.use((error, _req, res, _next) => {
  res.status(error.statusCode ?? 500).json({ message: error.message });
});
const server = app.listen(0, "127.0.0.1");
before(async () => {
  await new Promise((resolve) => server.once("listening", resolve));
});
after(async () => {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await prisma.$disconnect();
});

test("mobile profile update authenticates, validates and reuses profile behavior", async () => {
  const url = `http://127.0.0.1:${server.address().port}/api/mobile/profile`;
  const token = jwt.sign({ userId: 1 }, process.env.JWT_SECRET);
  const request = (body, authorization = `Bearer ${token}`) =>
    fetch(url, {
      method: "PUT",
      headers: { "content-type": "application/json", authorization },
      body: JSON.stringify(body),
    });

  assert.equal((await request({ name: "Updated User" }, "")).status, 401);
  assert.equal((await request({ name: "x" })).status, 400);
  assert.equal((await request({ email: "taken@example.com" })).status, 400);

  const response = await request({ name: "Updated User", id: 2 });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.data.id, 1);
  assert.equal(result.data.name, "Updated User");
  assert.equal(user.emailVerifiedAt.toISOString(), "2025-01-01T00:00:00.000Z");

  const emailResponse = await request({ email: "updated@example.com" });
  assert.equal(emailResponse.status, 200);
  assert.equal((await emailResponse.json()).data.email, "updated@example.com");
  assert.equal(user.emailVerifiedAt, null);
});
