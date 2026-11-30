(() => {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const videos = [...document.querySelectorAll('.landing-motion')];
  const hero = document.querySelector('.hub .hero-hero');
  const poster = hero.getAttribute('src');
  const visible = new Set();
  const toggle = document.querySelector('.landing-motion-toggle');
  let paused = false;
  let heroFailed = false;
  const base = '/Assets/beemops/web/';
  const sources = {
    'studio-operator': 'studio-console-5s.mp4',
    'calendar-keeper': 'landing-calendar.mp4',
    'media-librarian': 'landing-library.mp4',
    delivery: 'landing-delivery.mp4'
  };
  function update() {
    const enabled = !document.hidden && !reduce.matches && !paused;
    const heroSrc = enabled && visible.has(hero) && !heroFailed
      ? '/Assets/beemops/web/landing-hero-idle.webp' : poster;
    if (hero.getAttribute('src') !== heroSrc) hero.src = heroSrc;
    toggle.hidden = reduce.matches;
    for (const video of videos) {
      const src = video.dataset.motionSrc;
      if (!enabled || !visible.has(video) || !src) {
        video.pause();
        video.classList.remove('is-playing');
        continue;
      }
      if (video.getAttribute('src') !== src) {
        video.classList.remove('is-playing');
        video.src = src;
      }
      if (video.paused) video.play().catch(() => video.classList.remove('is-playing'));
    }
  }
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting) visible.add(entry.target);
      else visible.delete(entry.target);
    }
    update();
  }, { threshold: .25 });
  observer.observe(hero);
  for (const video of videos) {
    video.addEventListener('playing', () => video.classList.add('is-playing'));
    video.addEventListener('error', () => video.classList.remove('is-playing'));
    observer.observe(video);
  }
  hero.addEventListener('error', () => { heroFailed = true; update(); });
  toggle.addEventListener('click', () => {
    paused = !paused;
    toggle.textContent = paused ? 'Play artwork motion' : 'Pause artwork motion';
    update();
  });
  const panel = document.querySelector('.panel-img');
  const panelVideo = document.querySelector('.panel-motion');
  new MutationObserver(() => {
    const key = Object.keys(sources).find(name => panel.getAttribute('src').includes(name));
    panelVideo.dataset.motionSrc = key ? base + sources[key] : '';
    update();
  }).observe(panel, { attributeFilter: ['src'] });
  reduce.addEventListener('change', update);
  document.addEventListener('visibilitychange', update);
})();
