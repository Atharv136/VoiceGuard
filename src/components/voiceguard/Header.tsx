import { Link } from "@tanstack/react-router";
import { Logo } from "./Logo";
import { useAuth } from "@/store/auth";
import { Menu, Moon, Sun } from "lucide-react";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";

const mobileLinks = [
  { to: "/awareness", label: "Scam feed" },
  { to: "/phrases", label: "Phrase library" },
  { to: "/phone-check", label: "Phone check" },
  { to: "/scam-risk-checker", label: "Scam Risk Checker" },
  { to: "/live", label: "Live demo" },
] as const;

export function Header() {
  const { user, theme, setTheme } = useAuth();
  return (
    <header className="sticky top-0 z-30 border-b bg-background/85 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 md:px-6">
        <Logo />
        <nav className="hidden items-center gap-6 md:flex">
          <Link to="/awareness" className="text-sm font-medium text-muted-foreground hover:text-foreground">Scam feed</Link>
          <Link to="/phrases" className="text-sm font-medium text-muted-foreground hover:text-foreground">Phrase library</Link>
          <Link to="/phone-check" className="text-sm font-medium text-muted-foreground hover:text-foreground">Phone check</Link>
          <Link to="/scam-risk-checker" className="text-sm font-medium text-muted-foreground hover:text-foreground">Scam Risk Checker</Link>
          <Link to="/live" className="text-sm font-medium text-muted-foreground hover:text-foreground">Live demo</Link>
        </nav>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            className="tap-target grid h-10 w-10 place-items-center rounded-md text-muted-foreground hover:bg-muted"
            aria-label="Toggle theme"
          >
            {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          {user ? (
            <Link to="/dashboard" className="tap-target hidden items-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90 sm:inline-flex">
              Dashboard
            </Link>
          ) : (
            <>
              <Link to="/login" className="tap-target hidden items-center px-3 text-sm font-medium text-foreground sm:inline-flex">Log in</Link>
              <Link to="/signup" className="tap-target hidden items-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90 sm:inline-flex">
                Create account
              </Link>
            </>
          )}
          <Sheet>
            <SheetTrigger asChild>
              <button className="tap-target grid h-10 w-10 place-items-center rounded-md text-muted-foreground hover:bg-muted md:hidden" aria-label="Open menu">
                <Menu className="h-5 w-5" />
              </button>
            </SheetTrigger>
            <SheetContent side="right" className="w-72 p-0">
              <nav className="flex flex-col gap-1 p-4 pt-6">
                {mobileLinks.map((l) => (
                  <Link key={l.to} to={l.to} className="tap-target flex items-center rounded-md px-3 text-sm font-medium text-foreground hover:bg-muted">
                    {l.label}
                  </Link>
                ))}
                {user ? (
                  <Link to="/dashboard" className="tap-target mt-3 flex items-center justify-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground">
                    Dashboard
                  </Link>
                ) : (
                  <div className="mt-3 flex flex-col gap-2">
                    <Link to="/login" className="tap-target flex items-center justify-center rounded-md border px-4 text-sm font-semibold">
                      Log in
                    </Link>
                    <Link to="/signup" className="tap-target flex items-center justify-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground">
                      Create account
                    </Link>
                  </div>
                )}
              </nav>
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
  );
}
