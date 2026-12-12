import { ChatWidget } from '@/components/ai/ChatWidget';
import { LandingNav } from '@/components/landing/LandingNav';
import { Hero } from '@/components/landing/Hero';
import {
  Features,
  FeaturedFacilities,
  FinalCta,
  HowItWorks,
  LandingFooter,
  PopularSports,
  Stats,
  Audiences,
  SportsTicker,
} from '@/components/landing/Sections';

export function Landing() {
  return (
    <div className="min-h-screen app-canvas">
      <LandingNav />
      <main>
        <Hero />
        <div className="mt-6"><SportsTicker /></div>
        <Features />
        <HowItWorks />
        <PopularSports />
        <FeaturedFacilities />
        <Stats />
        <Audiences />
        <FinalCta />
      </main>
      <LandingFooter />
      {/* Visitors can ask general questions; signed-in users get their own chat here too. */}
      <ChatWidget />
    </div>
  );
}
