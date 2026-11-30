import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { createSession, verifyPassword, isAllowedAppointmentUser, toSessionUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { username, password } = body;

    if (!username || !password) {
      return NextResponse.json(
        { error: "Username and password are required" },
        { status: 400 }
      );
    }

    const cleanUsername = String(username).trim().toLowerCase();

    // 1. Exact username lookup
    let user = await db.user.findUnique({
      where: { username: cleanUsername },
      include: { permissions: true },
    });

    // 2. Case-insensitive lookup fallback
    if (!user) {
      user = await db.user.findFirst({
        where: {
          username: { equals: cleanUsername, mode: "insensitive" },
        },
        include: { permissions: true },
      });
    }

    if (!user || !user.isActive) {
      return NextResponse.json(
        { error: "Invalid username or password" },
        { status: 401 }
      );
    }

    // Passwords are managed in the Consignment app (Admin → Users). No fallback passwords.
    const isValid = await verifyPassword(password, user.passwordHash);
    if (!isValid) {
      return NextResponse.json(
        { error: "Invalid username or password" },
        { status: 401 }
      );
    }

    // Access gate: the "Logistics app desks" permission on at least one platform.
    if (!isAllowedAppointmentUser(user)) {
      return NextResponse.json(
        {
          error:
            "Access Denied: you need the 'Logistics app desks' permission. Ask an administrator to grant it in Consignment → Admin → Users.",
        },
        { status: 403 }
      );
    }

    await createSession(user.id);

    return NextResponse.json({ success: true, user: toSessionUser(user) });
  } catch (error: any) {
    return NextResponse.json(
      { error: error.message || "Authentication error" },
      { status: 500 }
    );
  }
}
