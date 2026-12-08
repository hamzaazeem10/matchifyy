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
    </div>
  );
}
