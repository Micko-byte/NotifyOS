import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";

export function Field({ label, ...props }: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block text-sm font-medium">
      {label}
      <input {...props} className="mt-1 block w-full rounded-md border border-black/15 bg-white px-3 py-2 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-accent" />
    </label>
  );
}

export function Button({ variant = "primary", ...props }: { variant?: "primary" | "secondary" } & ButtonHTMLAttributes<HTMLButtonElement>) {
  const look = variant === "primary" ? "bg-brand text-white hover:bg-brand-secondary" : "border border-black/15 bg-white hover:bg-accent";
  return <button {...props} className={`rounded-md px-3 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50 ${look} ${props.className ?? ""}`} />;
}

export function Alert({ tone = "error", children }: { tone?: "error" | "info"; children: ReactNode }) {
  const look = tone === "error" ? "border-red-200 bg-red-50 text-red-800" : "border-accent bg-accent text-ink";
  return <p role="alert" className={`rounded-md border px-3 py-2 text-sm ${look}`}>{children}</p>;
}

export function AuthCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-brand p-4">
      <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-lg">
        <p className="text-xs font-semibold uppercase tracking-widest text-muted">Notify OS</p>
        <h1 className="mt-1 mb-5 text-xl font-semibold">{title}</h1>
        {children}
      </div>
    </main>
  );
}
