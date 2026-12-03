import { PublicChrome } from "@/components/public-chrome";

// Chrome of the public booking pages (/agendar): see PublicChrome.
export default function BookingLayout({ children }: LayoutProps<"/agendar">) {
  return <PublicChrome>{children}</PublicChrome>;
}
