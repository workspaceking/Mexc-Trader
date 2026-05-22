import { cookies } from "next/headers";
import { redirect } from "next/navigation";

async function login(formData: FormData) {
  "use server";
  const token = String(formData.get("token") ?? "");
  if (!token) return;
  const c = await cookies();
  c.set("op_token", token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  });
  redirect("/");
}

export default function LoginPage() {
  return (
    <main className="min-h-screen flex items-center justify-center p-6">
      <form action={login} className="w-full max-w-sm bg-panel border border-border rounded-lg p-6 space-y-4">
        <h1 className="text-lg font-semibold">Operator login</h1>
        <p className="text-sm text-muted">
          Paste the shared secret. It is stored as an httpOnly cookie and forwarded to the engine on every request.
          The engine also enforces an IP allowlist.
        </p>
        <input
          name="token"
          type="password"
          autoComplete="off"
          placeholder="OPERATOR_SHARED_SECRET"
          className="w-full bg-bg border border-border rounded px-3 py-2 text-sm"
        />
        <button type="submit" className="w-full bg-ok text-bg font-medium rounded py-2 hover:opacity-90">
          Sign in
        </button>
      </form>
    </main>
  );
}
