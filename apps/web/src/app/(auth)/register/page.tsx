import type { Metadata } from "next";
import Link from "next/link";
import { RegisterForm } from "./register-form";

export const metadata: Metadata = { title: "Create workspace" };

export default function RegisterPage() {
  const allowRegistration = (process.env.ALLOW_REGISTRATION ?? "true").toLowerCase() !== "false";
  if (!allowRegistration) {
    return (
      <div>
        <h2 className="text-2xl font-semibold tracking-tight">Registration is closed</h2>
        <p className="mt-2 text-sm text-muted-foreground">Ask your workspace admin to create an account for you.</p>
        <Link href="/login" className="mt-6 inline-block text-sm font-medium text-primary hover:underline">
          Back to sign in
        </Link>
      </div>
    );
  }
  return <RegisterForm />;
}
