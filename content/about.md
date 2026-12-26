---
title: "About"
layout: "about"
url: "/about"
summary: "about"
---

<meta name="viewport" content="width=device-width, initial-scale=1.0">

<section class="about-hero">
<!-- Profile Section -->
<div class="profile-section">
  <img 
    src="/images/about/profile-face.jpg"
    alt="Utkarsh Sharma" 
    class="profile-image">
  <h2 class="profile-name">Utkarsh Sharma</h2>
  <p class="profile-title">ML Engineer @ Netradyne<br>M.Tech, IISc Bangalore</p>
  
  <!-- CV Button -->
  <a href="/CV/CV_Utkarsh_Sharma.pdf" class="about-link">
    <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
      <path fill="#5b4a9c" d="M0 0h28v28H0z"/>
      <path fill="#fff" d="M5 5h10v3H5z"/>
      <path fill="#cfc7ea" d="M5 11h18v1.5H5zM5 14.5h18V16H5zM5 18h18v1.5H5zM5 21.5h11V23H5z"/>
    </svg>
    View CV
  </a>
</div>

  <!-- Bio Section -->
  <div class="bio-section">
    <h3 class="about-h3">About Me</h3>
    <p class="bio-text">
      I work on rendering: physically based and differentiable rendering, path guiding, light transport and inverse graphics. I'm also learning piano and painting.
    </p>
    <div class="social-links">
      <a href="https://www.linkedin.com/in/utkarsh-sharma-83883a216/" class="social-icon linkedin-icon" aria-label="LinkedIn">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
          <path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.225 0z"/>
        </svg>
      </a>
      <a href="https://github.com/USharma002" class="social-icon github-icon" aria-label="GitHub">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
          <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/>
        </svg>
      </a>
      <a href="mailto:utkarshsharma1in100@gmail.com" class="social-icon email-icon" aria-label="Email">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
          <path d="M20 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 4l-8 5-8-5V6l8 5 8-5v2z"/>
        </svg>
      </a>
      <a href="/about/3d/" class="cornell-icon" aria-label="Explore in 3D" data-label="Explore in 3D">
        <svg width="44" height="44" viewBox="0 0 44 44" aria-hidden="true">
          <path fill="#b9a99f" d="M0 0h44L31 12H13z"/>
          <path fill="#c0392b" d="M0 0l13 12v19L0 44z"/>
          <path fill="#5b4a9c" d="M44 0L31 12v19l13 13z"/>
          <path fill="#e6dad0" d="M13 12h18v19H13z"/>
          <path fill="#cbbdb2" d="M13 31h18l13 13H0z"/>
          <path fill="#fffaf0" d="M17 5h10l-1.5 3.5h-7z"/>
          <path fill="#8d8078" d="M23 19h6v15h-6z"/>
          <path fill="#4a4144" d="M14 27h8v9h-8z"/>
        </svg>
      </a>
    </div>
  </div>
</section>

<hr class="about-rule">

<section class="about-projects">
  <h3 class="about-h3">Projects</h3>
  <p class="about-lede">Projects spanning rendering, computer graphics, and machine learning.</p>

  <!-- Futaba Renderer -->
  <article class="project-container">
    <div class="project-media">
      <video class="project-clip" src="/images/about/projects/futaba.mp4" poster="/images/about/projects/futaba.jpg" width="960" height="540" aria-label="Scenes rendered in Futaba: two ships on a whirlpool, Anor Londo at sunset and a cloud" muted loop playsinline preload="none"></video>
    </div>
    <div class="project-body">
      <h4>Futaba Renderer</h4>
      <ul class="project-tags"><li>C++</li><li>CUDA</li><li>OptiX</li></ul>
      <p>A physically based renderer in C++ and CUDA on NVIDIA OptiX. It reads Mitsuba 3 scenes and checks each feature against it.</p>
      <div class="about-project-actions">
        <a href="https://github.com/USharma002/futaba-renderer" class="about-project-action" target="_blank" rel="noopener">GitHub</a>
        <a href="https://usharma002.github.io/futaba-renderer/report.html" class="about-project-action" target="_blank" rel="noopener">Documentation</a>
        <a href="https://usharma002.github.io/futaba-renderer/gallery.html" class="about-project-action" target="_blank" rel="noopener">Gallery</a>
      </div>
      <p class="project-credit"><a href="https://disneyanimation.com/resources/clouds/" target="_blank" rel="noopener">Cloud</a> © 2017 Disney (<a href="https://creativecommons.org/licenses/by-sa/3.0/" target="_blank" rel="noopener">CC BY-SA 3.0</a>), Anor Londo © FromSoftware</p>
    </div>
  </article>

  <!-- Nabla Renderer -->
  <article class="project-container">
    <div class="project-media">
      <video class="project-clip" src="/images/about/projects/nabla.mp4" poster="/images/about/projects/nabla.jpg" width="960" height="540" aria-label="The texture of Mars is optimized until the render matches Earth" muted loop playsinline preload="none"></video>
    </div>
    <div class="project-body">
      <h4>Nabla Renderer</h4>
      <ul class="project-tags"><li>PyTorch</li><li>Differentiable rendering</li></ul>
      <p>A differentiable renderer built in PyTorch. Implements automatic differentiation and physically based formulations (like Path Replay Backpropagation) for inverse rendering.</p>
      <div class="about-project-actions">
        <a href="https://github.com/USharma002/nabla-renderer" class="about-project-action" target="_blank" rel="noopener">GitHub</a>
        <a href="https://usharma002.github.io/nabla-renderer/" class="about-project-action" target="_blank" rel="noopener">Documentation</a>
        <a href="/posts/intro-to-differentiable-rendering" class="about-project-action">Blog Post</a>
      </div>
    </div>
  </article>

  <!-- Neural Path Guiding -->
  <article class="project-container">
    <div class="project-media">
      <video class="project-clip" src="/images/about/projects/path-guiding.mp4" poster="/images/about/projects/path-guiding.jpg" width="960" height="540" aria-label="A Cornell box without and with guiding, next to the learned sampling distribution" muted loop playsinline preload="none"></video>
    </div>
    <div class="project-body">
      <h4>Neural Path Guiding</h4>
      <ul class="project-tags"><li>Python</li><li>Mitsuba 3</li></ul>
      <p>A research framework for experimenting with neural path guiding in Mitsuba 3. Includes PDF visualization, prototype integrators, and spherical sensor tools.</p>
      <div class="about-project-actions">
        <a href="https://github.com/USharma002/py-neural-path-guiding" class="about-project-action" target="_blank" rel="noopener">GitHub</a>
        <a href="/posts/neural-importance-sampling-path-tracing" class="about-project-action">Blog Post</a>
      </div>
    </div>
  </article>

  <!-- Scalar Field Reconstructor -->
  <article class="project-container">
    <div class="project-media">
      <video class="project-clip" src="/images/about/projects/volpath.mp4" poster="/images/about/projects/volpath.jpg" width="960" height="540" aria-label="A simulated spiral galaxy, reconstructed from particles and volume rendered" muted loop playsinline preload="none"></video>
    </div>
    <div class="project-body">
      <h4>Scalar Field Reconstructor</h4>
      <ul class="project-tags"><li>Python</li><li>Visualization</li></ul>
      <p>A Python application for loading, visualizing, and resampling scalar field point cloud data. Supports interpolation, octree-based reconstruction, and neural methods.</p>
      <div class="about-project-actions">
        <a href="https://github.com/USharma002/VolPath" class="about-project-action" target="_blank" rel="noopener">GitHub</a>
      </div>
      <p class="project-credit">Data: <a href="https://www.tng-project.org/" target="_blank" rel="noopener">IllustrisTNG</a></p>
    </div>
  </article>

  <!-- Vision Transformer -->
  <article class="project-container">
    <div class="project-media">
      <video class="project-clip" src="/images/about/projects/vit.mp4" poster="/images/about/projects/vit.jpg" width="960" height="540" aria-label="Attention of a Vision Transformer over photos while it trains" muted loop playsinline preload="none"></video>
    </div>
    <div class="project-body">
      <h4>Vision Transformer Experiments</h4>
      <ul class="project-tags"><li>Deep learning</li></ul>
      <p>Implementation and experiments with Vision Transformers for scene understanding.</p>
      <div class="about-project-actions">
        <a href="/posts/transformer-model/" class="about-project-action">Blog Post</a>
      </div>
      <p class="project-credit">Photos: <a href="https://cs.stanford.edu/~acoates/stl10/" target="_blank" rel="noopener">STL-10</a></p>
    </div>
  </article>
</section>

<style>
/* About Section Styles */
.about-hero {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 1.5rem 3rem;
  padding: 1.5rem 2rem 0.5rem;
  font-family: system-ui, -apple-system, sans-serif;
  max-width: 800px;
  margin: 0 auto;
}

.profile-section {
  flex: 0 0 220px;
  text-align: center;
}

.profile-image {
  width: 180px;
  height: 180px;
  object-fit: cover;
  border-radius: 50%;
  box-shadow: 0 8px 24px rgba(0,0,0,0.12);
  margin: 0 auto;
  border: 4px solid var(--theme, #fff);
}

.profile-name {
  margin-top: 1.2rem;
  font-size: 1.5rem;
  font-weight: 700;
  letter-spacing: -0.02em;
}

.profile-title {
  font-size: 0.95rem;
  color: var(--content, #666);
  margin-bottom: 1rem;
  opacity: 0.8;
}

.bio-section {
  flex: 0 1 450px;
  min-width: 280px;
}

.social-links {
  display: flex;
  gap: 1rem;
  margin-top: 1.8rem;
}

.social-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  color: white;
  text-decoration: none;
  transition: opacity 0.15s ease;
}

.social-icon:hover,
.social-icon:focus-visible {
  opacity: 0.8;
  color: white;
  text-decoration: none;
}

.linkedin-icon { background-color: #0A66C2; }
.email-icon { background-color: #EA4335; }
.github-icon { background-color: #24292f; }
.dark .github-icon, .dark .github-icon:hover { background-color: #e6e6e6; color: #24292f; }

.cornell-icon { position: relative; display: block; flex: none; }
.cornell-icon svg { display: block; border-radius: 50%; transition: transform 0.2s ease; }
.cornell-icon:hover svg,
.cornell-icon:focus-visible svg { transform: scale(1.12); }
.cornell-icon::after {
  content: attr(data-label);
  position: absolute;
  left: calc(100% + 0.7rem);
  top: 50%;
  transform: translateY(-50%);
  white-space: nowrap;
  font-size: 0.85rem;
  color: var(--secondary);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.15s ease;
}
.cornell-icon:hover::after,
.cornell-icon:focus-visible::after { opacity: 1; }

.about-link {
  display: inline-flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.35rem 0.8rem 0.35rem 0.4rem;
  border-radius: 6px;
  background: var(--code-bg);
  color: var(--primary);
  font-size: 0.9rem;
  font-weight: 600;
  line-height: 1.4;
  text-decoration: none;
  transition: background-color 0.15s ease;
}
.about-link svg { flex: none; border-radius: 4px; }
.about-link:hover,
.about-link:focus-visible { background: var(--tertiary); color: var(--primary); text-decoration: none; }

.about-rule {
  margin: 2.5rem auto 2.5rem;
  max-width: calc(800px - 4rem);
  border: none;
  border-top: 1px solid var(--border);
}

.about-h3 { margin-bottom: 0.6rem; font-size: 1.8rem; }
.bio-text { line-height: 1.7; font-size: 1.05rem; margin-bottom: 1rem; color: var(--content); }

.about-projects { max-width: 800px; margin: 0 auto; padding: 0 2rem; }
.about-lede { margin: 0 0 1.4rem; color: var(--secondary); line-height: 1.6; }

.project-body h4 { margin: 0; font-size: 1.1rem; line-height: 1.25; }
.project-body p { width: 100%; margin: 0; color: var(--secondary); line-height: 1.5; font-size: 0.95rem; }

.project-tags { display: flex; flex-wrap: wrap; gap: 0.35rem; margin: 0; padding: 0; list-style: none; }
.project-tags li {
  margin: 0;
  padding: 0.05rem 0.55rem;
  border-radius: 6px;
  background: var(--code-bg);
  color: var(--secondary);
  font-size: 0.75rem;
  font-weight: 600;
}

.project-container {
  display: flex;
  gap: 1.5rem;
  align-items: flex-start;
  margin-bottom: 1.6rem;
}
.project-container .project-body { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 0.7rem; flex: 1; min-width: 0; }

.project-media {
  position: relative;
  width: 280px;
  aspect-ratio: 16 / 9;
  border-radius: 8px;
  overflow: hidden;
  flex-shrink: 0;
  background: var(--code-bg);
}

.project-clip { display: block; width: 100%; height: 100%; object-fit: cover; }
.project-body .project-credit { width: auto; font-size: 0.78rem; }
.project-credit a { text-decoration: underline; text-underline-offset: 2px; }

@media (max-width: 768px) {
  .about-hero { padding: 1rem 1rem 0; }
  .about-projects { padding: 0 1rem; }
  .about-rule { margin: 2rem 1rem; }
  .project-container { flex-direction: column; align-items: stretch; gap: 0.8rem; margin-bottom: 1.8rem; }
  .project-container .project-body { flex: none; }
  .project-media { width: 100%; }
  .about-h3 { font-size: 1.4rem; }
}
</style>
