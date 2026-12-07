import type { Metadata } from "next";
import Link from "next/link";
import { Geist, Geist_Mono } from "next/font/google";
import { GoalsSidebar } from "@/components/goals-sidebar";
import { NavLinks } from "@/components/nav-links";
import { SessionsSidebar } from "@/components/sessions-sidebar";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    default: "Ninja Coach",
    template: "%s | Ninja Coach",
  },
  description: "Your AI life coach — daily and weekly check-ins on goals and progress.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
        <div className="flex items-center justify-between gap-3 border-b border-zinc-200 px-6 py-4 dark:border-zinc-800 lg:hidden">
          <Link
            href="/"
            className="text-lg font-semibold tracking-tight hover:text-zinc-600 dark:hover:text-zinc-300"
          >
            Ninja Coach
          </Link>
          <NavLinks />
        </div>
        <div className="flex min-h-0 flex-1">
          <SessionsSidebar />
          <main className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</main>
          <aside className="hidden min-h-0 w-64 shrink-0 space-y-4 overflow-y-auto py-8 pr-6 xl:block">
            <GoalsSidebar />
          </aside>
        </div>
      </body>
    </html>
  );
}