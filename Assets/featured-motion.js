// Play the hero once while visible and leave the controls available for a replay.
(() => {
  const video = document.querySelector('.hero-motion');
  if (!video || !video.canPlayType('video/mp4')) return;
  const frame = video.parentElement;
  const button = frame.querySelector('.hero-motion-toggle');
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  let visible = false;
  let userPaused = false;
  let failed = false;

  const play = () => {
    if (reduce.matches || failed || !video.paused) return;
    if (!video.hasAttribute('src')) video.src = video.dataset.src;
    video.play().catch(() => {});
  };
  const update = () => {
    button.hidden = reduce.matches || failed;
    if (reduce.matches) frame.classList.remove('is-playing-video');
    if (reduce.matches || document.hidden || !visible) {
      video.pause();
    } else if (!userPaused && !video.ended) {
      play();
    }
  };

  video.addEventListener('playing', () => {
    if (!reduce.matches) frame.classList.add('is-playing-video');
    button.textContent = 'Pause animation';
  });
  video.addEventListener('pause', () => {
    button.textContent = video.ended ? 'Replay animation' : 'Play animation';
  });
  video.addEventListener('ended', () => { button.textContent = 'Replay animation'; });
  video.addEventListener('error', () => {
    failed = true;
    frame.classList.remove('is-playing-video');
    button.hidden = true;
  });
  button.addEventListener('click', () => {
    userPaused = !video.paused;
    if (userPaused) video.pause();
    else play();
  });
  reduce.addEventListener('change', update);
  document.addEventListener('visibilitychange', update);
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      update();
    }, { threshold: .25 }).observe(frame);
  }
  update();
})();
