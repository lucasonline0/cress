/// <reference types="vite/client" />
import React, { useEffect, useState } from 'react';
import { frameworkIds, frameworks } from '../../src/multiframework/catalog';
import cressy from './news/cressy.png';
import { guide, type Section } from './guide';
import { Mascot } from './Mascot';
import { Modal } from './UI';

export interface Slide { image: string; alt: string; label: string }
export interface Release { version: string; intro: string; slides: Slide[]; sections: Section[] }

// Real captures of the app reading a small sample project in each framework.
const captures = import.meta.glob<string>('./news/frameworks/*.webp', { eager: true, query: '?url', import: 'default' });
const frameworkSlides: Slide[] = frameworkIds.map(id => ({ image: captures[`./news/frameworks/${id}.webp`]!, label: frameworks[id].label,
  alt: `Access Explorer showing routes of a sample ${frameworks[id].label} project.` }));

/** Newest first. Add an entry only for releases with something a person can see. */
export const releases: Release[] = [
  { version: '0.9.0',
    intro: `Cress reads ${frameworkIds.length} frameworks, and our sprout now has a name: Cressy. Here is everything you can do in the app today.`,
    slides: [...frameworkSlides, { image: cressy, label: 'Meet Cressy', alt: 'The Cress welcome screen with Cressy waving.' }],
    sections: guide },
];

/** The current picture in front, with up to two neighbors on each side turned away. */
function Carousel({ slides }: { slides: Slide[] }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const count = slides.length;
  const go = (step: number) => setIndex(current => (current + step + count) % count);
  useEffect(() => {
    if (paused || document.documentElement.dataset.motion === 'off' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setInterval(() => go(1), 3000);
    return () => window.clearInterval(timer);
  }, [paused, index]);
  const offset = (position: number) => ((position - index + count + Math.floor(count / 2)) % count) - Math.floor(count / 2);
  return <figure className="carousel" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}>
    <div className="stage">{slides.map((slide, position) => {
      const at = offset(position);
      if (Math.abs(at) > 2) return null;
      return <img key={slide.image} className={`card at${at}`} src={slide.image} alt={at ? '' : slide.alt}
        aria-hidden={at ? true : undefined} onClick={at ? () => go(at) : undefined}/>;
    })}</div>
    <figcaption>
      <button type="button" aria-label="Previous picture" onClick={() => go(-1)}>‹</button>
      <span><strong>{slides[index]!.label}</strong> {index + 1} / {count}</span>
      <button type="button" aria-label="Next picture" onClick={() => go(1)}>›</button>
    </figcaption>
  </figure>;
}

export function WhatsNew({ shown, close }: { shown: Release[]; close: () => void }) {
  if (!shown.length) return null;
  return <Modal title={`What’s new in Cress ${shown[0]!.version}`} close={close} className="whats-new">
    <div className="news" tabIndex={0} role="region" aria-label="Release notes">
      {shown.map(release => <article key={release.version}>
        <Carousel slides={release.slides}/>
        <p className="news-intro">{release.intro}</p>
        {release.sections.map(section => <section key={section.title}>
          <h3>{section.title}</h3>
          <p>{section.text}</p>
          <ul>{section.items.map(item => <li key={item}>{item}</li>)}</ul>
        </section>)}
      </article>)}
    </div>
    <div className="news-footer">
      <Mascot/>
      <span>Scroll to read everything</span>
      <button type="button" className="primary" autoFocus onClick={close}>Got it</button>
    </div>
    {/* Last in the DOM so the dialog focuses the main button first. */}
    <button type="button" className="icon-button dialog-close" aria-label="Close what’s new" onClick={close}>×</button>
  </Modal>;
}
