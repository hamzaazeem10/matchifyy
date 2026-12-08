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
} from '@/components/landing/Sections';

export function Landing() {
  return (
    <div className="min-h-screen bg-ink">
      <LandingNav />
      <main>
        <Hero />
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
