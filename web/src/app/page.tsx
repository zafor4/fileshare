import { PublicLibrary } from "@/components/PublicLibrary";
import { SiteHeader } from "@/components/SiteHeader";

export default function Home() {
  return <><SiteHeader /><main className="shell py-6 md:py-10"><PublicLibrary /></main></>;
}
