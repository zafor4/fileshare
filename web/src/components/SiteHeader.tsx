"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Cloud, Compass, HardDrive, LockKeyhole } from "lucide-react";
import { useAuth } from "@/lib/auth";

export function SiteHeader() {
  const { user, loading, registrationOpen, logout } = useAuth();
  const path = usePathname();
  return <header className="site-header">
    <div className="shell mast">
      <Link className="brand" href="/"><Cloud size={34} fill="currentColor"/>FileShare</Link>
      <nav aria-label="Main">
        <Link href="/" aria-current={path === "/" ? "page" : undefined}><Compass size={18}/>Browse</Link>
        <Link href="/vault" aria-current={path === "/vault" ? "page" : undefined}><LockKeyhole size={17}/>My vault</Link>
        {user && <Link href="/drives" aria-current={path === "/drives" ? "page" : undefined}><HardDrive size={17}/>Drives</Link>}
      </nav>
      <div className="flex items-center gap-2">
        {!loading && (user ? <>
          <span className="hidden truncate max-w-36 text-sm sm:block">{user.name || user.email}</span>
          <button className="btn btn-ghost" onClick={logout}>Sign out</button>
        </> : <>
          <Link href="/login" className={registrationOpen ? "btn" : "btn btn-primary"}>Sign in</Link>
          {registrationOpen && <Link href="/register" className="btn btn-primary">Register</Link>}
        </>)}
      </div>
    </div>
  </header>;
}
