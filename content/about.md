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
  <a href="/CV/CV_Utkarsh_Sharma.pdf" class="cv-download-button">
    📄 View CV
  </a>
</div>

  <!-- Bio Section -->
  <div class="bio-section">
    <h3 style="margin-bottom: 0.5rem; font-size: 1.8rem;">About Me</h3>
    <p style="line-height: 1.7; font-size: 1.05rem; margin-bottom: 1rem; color: var(--content, #444);">
      I'm a Machine Learning Engineer at <strong>Netradyne</strong> and an M.Tech graduate of the <strong>Indian Institute of Science</strong>. My interests are <strong>physically based and differentiable rendering</strong>, <strong>path guiding</strong>, <strong>light transport</strong> and <strong>inverse graphics</strong>.
    </p>
    <p style="line-height: 1.7; font-size: 1.05rem; color: var(--content, #444);">
      This site is where I share my thoughts, research, and projects. 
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
    </div>
  </div>
</section>

<hr style="margin: 1rem auto 3rem auto; max-width: 800px; border: none; border-top: 1px solid rgba(128, 128, 128, 0.3);">

<section style="max-width: 800px; margin: 0 auto; padding: 0 2rem;">
  <h3 style="margin-bottom: 1rem; font-size: 1.8rem;">Projects</h3>
  <p style="margin: -0.2rem 0 2rem 0; color: #666; line-height: 1.6;">
    A small selection of projects spanning rendering, computer graphics, and machine learning.
  </p>
  
  <!-- Futaba Renderer -->
  <div class="project-container" style="display: flex; gap: 2rem; align-items: flex-start; margin-bottom: 2.5rem;">
    <div class="project-img-hover" style="position: relative; width: 200px; height: 150px; border-radius: 8px; overflow: hidden; flex-shrink: 0;">
      <img src="/images/about/dragon-cbox.png" alt="Futaba Renderer Static" style="width: 100%; height: 100%; object-fit: cover; border-radius: 8px; display: block;">
      <img src="/images/about/futaba.gif" alt="Futaba Renderer Hover" style="width: 100%; height: 100%; object-fit: cover; border-radius: 8px; position: absolute; top: 0; left: 0; opacity: 0; transition: opacity 0.3s;">
    </div>
    <div>
      <h4 style="margin: 0 0 0.5rem 0; font-size: 1rem;">Futaba Renderer</h4>
      <p style="margin: 0.5rem 0 1rem 0; color: #666; line-height: 1.5;">
        A high-performance physically based renderer written in C++ and CUDA.
        The project focuses on clean architecture, GPU acceleration, and advanced rendering techniques.
      </p>
      <div class="about-project-actions">
        <a href="https://github.com/USharma002/futaba-renderer" class="about-project-action" target="_blank">Project Link</a>
      </div>
    </div>
  </div>

  <!-- Nabla Renderer -->
  <div class="project-container" style="display: flex; gap: 2rem; align-items: flex-start; margin-bottom: 2.5rem;">
    <div class="project-img-hover-split" style="position: relative; width: 200px; height: 150px; border-radius: 8px; overflow: hidden; flex-shrink: 0; background-color: #f8f9fa;">
      <!-- Static Diagonal Split (Base Render + Translation Gradient) -->
      <div style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; transition: opacity 0.3s;" class="split-static">
        <!-- Top-right triangle: Translation Gradient -->
        <img src="/images/about/teapot_fd_grad_x_shift_h_0.01.png" alt="Teapot Translation Gradient" style="position: absolute; width: 100%; height: 100%; object-fit: cover; clip-path: polygon(0 0, 100% 0, 100% 100%);">
        <!-- Bottom-left triangle: Base Render -->
        <img src="/images/about/teapot_base.png" alt="Teapot Base Render" style="position: absolute; width: 100%; height: 100%; object-fit: cover; clip-path: polygon(0 0, 100% 100%, 0 100%);">
      </div>
      <!-- Hover State: Optimization GIF -->
      <img src="/images/about/render_timelapse.gif" alt="Optimization GIF" style="width: 100%; height: 100%; object-fit: cover; border-radius: 8px; position: absolute; top: 0; left: 0; opacity: 0; transition: opacity 0.3s;" class="hover-gif">
    </div>
    <div>
      <h4 style="margin: 0 0 0.5rem 0; font-size: 1rem;">Nabla Renderer (PyTorch)</h4>
      <p style="margin: 0.5rem 0 1rem 0; color: #666; line-height: 1.5;">
        A custom differentiable renderer built in PyTorch. Implements automatic differentiation and physics-based rendering formulations (like Path Replay Backpropagation) for inverse rendering tasks.
      </p>
      <div class="about-project-actions">
        <a href="https://github.com/USharma002/nabla-renderer" class="about-project-action" target="_blank">Project Link</a>
        <a href="/posts/intro-to-differentiable-rendering" class="about-project-action">Blog Post</a>
      </div>
    </div>
  </div>

  <!-- Neural Path Guiding -->
  <div class="project-container" style="display: flex; gap: 2rem; align-items: flex-start; margin-bottom: 2.5rem;">
    <div class="project-img-hover" style="position: relative; width: 200px; height: 150px; border-radius: 8px; overflow: hidden; flex-shrink: 0;">
      <img src="/images/about/neural_path_guiding.png" alt="Neural Path Guiding Static" style="width: 100%; height: 100%; object-fit: cover; border-radius: 8px; display: block;">
      <img src="/images/about/learning_pdf.gif" alt="Neural Path Guiding GIF" style="width: 100%; height: 100%; object-fit: cover; border-radius: 8px; position: absolute; top: 0; left: 0; opacity: 0; transition: opacity 0.3s;">
    </div>
    <div>
      <h4 style="margin: 0 0 0.5rem 0; font-size: 1rem;">Neural Path Guiding (Python)</h4>
      <p style="margin: 0.5rem 0 1rem 0; color: #666; line-height: 1.5;">
        Flexible research framework for experimenting with neural path guiding in Mitsuba 3 using Python.
        Includes PDF visualization, prototype integrators, and spherical sensor tools.
      </p>
      <div class="about-project-actions">
        <a href="https://github.com/USharma002/py-neural-path-guiding" class="about-project-action" target="_blank">Project Link</a>
        <a href="/posts/neural-importance-sampling-path-tracing" class="about-project-action">Blog Post</a>
      </div>
    </div>
  </div>


  <!-- Project 2 -->
  <div class="project-container" style="display: flex; gap: 2rem; align-items: flex-start; margin-bottom: 2.5rem;">
    <div class="project-img-hover" style="position: relative; width: 200px; height: 150px; border-radius: 8px; overflow: hidden; flex-shrink: 0;">
      <img src="/images/about/volpath.png" alt="Scalar Field Static" style="width: 100%; height: 100%; object-fit: cover; border-radius: 8px; display: block;">
      <img src="/images/about/volpath.webp" alt="Scalar Field GIF" style="width: 100%; height: 100%; object-fit: cover; border-radius: 8px; position: absolute; top: 0; left: 0; opacity: 0; transition: opacity 0.3s;">
    </div>
    <div>
      <h4 style="margin: 0 0 0.5rem 0; font-size: 1rem;">Scalar Field Reconstructor</h4>
      <p style="margin: 0.5rem 0 1rem 0; color: #666; line-height: 1.5;">
        A Python application for loading, visualizing, and resampling scalar field point cloud data.
        Supports interpolation, octree-based reconstruction, and neural methods.
      </p>
      <div class="about-project-actions">
        <a href="https://github.com/USharma002/VolPath" class="about-project-action" target="_blank">Project Link</a>
      </div>
    </div>
  </div>

  <!-- VIT Project Placeholder -->
  <div class="project-container" style="display: flex; gap: 2rem; align-items: flex-start; margin-bottom: 2.5rem; opacity: 1;">
    <div class="project-img-hover" style="position: relative; width: 200px; height: 150px; border-radius: 8px; overflow: hidden; flex-shrink: 0;">
      <img src="/images/transformer/attention_head_output.png" alt="ViT" style="width: 100%; height: 100%; object-fit: cover; border-radius: 8px; display: block;">
      <img src="/images/about/vit.gif" alt="ViT" style="width: 100%; height: 100%; object-fit: cover; border-radius: 8px; position: absolute; top: 0; left: 0; opacity: 0; transition: opacity 0.3s;">
    </div>
    <div>
      <h4 style="margin: 0 0 0.5rem 0; font-size: 1rem;">Vision Transformer Experiments</h4>
      <p style="margin: 0.5rem 0 1rem 0; color: #666; line-height: 1.5;">
        Implementation and experiments with Vision Transformers for scene understanding.
        <!-- <br><span style="font-style: italic; color: #888;">(Private repository, coming soon)</span> -->
      </p>
      <div class="about-project-actions">
        <a href="https://usharma002.github.io/posts/transformer-model/" class="about-project-action">Blog Post</a>
      </div>
    </div>
  </div>
</section>



<style>
/* About Section Styles */
.about-hero {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 3.5rem;
  padding: 1.5rem 1rem;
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
  transition: transform 0.3s ease, box-shadow 0.3s ease;
}

.profile-image:hover {
  transform: translateY(-4px) scale(1.02);
  box-shadow: 0 12px 28px rgba(0,0,0,0.18);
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
  transition: transform 0.2s cubic-bezier(0.2, 0.8, 0.2, 1), box-shadow 0.2s ease;
}

.social-icon:hover {
  transform: translateY(-3px) scale(1.05);
  box-shadow: 0 6px 16px rgba(0,0,0,0.2);
  color: white;
  text-decoration: none;
}

.linkedin-icon { background-color: #0A66C2; }
.email-icon { background-color: #EA4335; }
.github-icon { background-color: #24292f; }
.dark .github-icon, .dark .github-icon:hover { background-color: #e6e6e6; color: #24292f; }

.project-container {
  display: flex !important;
  gap: 2.25rem !important;
  align-items: stretch !important;
  margin-bottom: 2.8rem !important;
}

.project-container > div:last-child {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
}

.project-container h4 {
  margin: 0 0 0.6rem 0 !important;
  line-height: 1.25;
}

.project-container p {
  margin: 0.4rem 0 1rem 0 !important;
}

.project-img-hover:hover img:first-child {
  opacity: 0 !important;
}
.project-img-hover:hover img:last-child {
  opacity: 1 !important;
}
.project-img-hover img:last-child {
  pointer-events: none;
}
.project-img-hover img {
  transition: opacity 0.3s;
}

.project-img-hover-split:hover .split-static {
  opacity: 0 !important;
}
.project-img-hover-split:hover .hover-gif {
  opacity: 1 !important;
}

/* Tablet and larger (keep desktop layout) */
@media (min-width: 769px) {
  .project-container {
    display: flex !important;
    flex-direction: row !important;
    gap: 2.25rem !important;
    align-items: stretch !important;
  }
  .project-img-hover, .project-img-hover-split {
    width: 320px !important;
    height: 200px !important;
  }
}

/* Mobile devices (switch to vertical layout) */
@media (max-width: 768px) {
  section {
    padding: 0 1rem !important;
  }
  
  .project-container {
    display: flex !important;
    flex-direction: column !important;
    gap: 1.1rem !important;
    margin-bottom: 2rem !important;
  }
  
  .project-img-hover, .project-img-hover-split {
    width: 100% !important;
    max-width: 320px !important;
    height: 200px !important;
    margin: 0 auto !important;
  }
  
  h3 {
    font-size: 1.3rem !important;
  }
  
  h4 {
    font-size: 0.95rem !important;
  }
  
  p {
    font-size: 0.9rem !important;
  }
}

/* Small phones */
@media (max-width: 480px) {
  section {
    padding: 0 0.75rem !important;
  }
  
  .project-container {
    flex-direction: column !important;
    gap: 0.8rem !important;
  }
  
  .project-img-hover, .project-img-hover-split {
    width: 100% !important;
    max-width: 280px !important;
    height: 176px !important;
  }
  
  h3 {
    font-size: 1.1rem !important;
  }
  
  h4 {
    font-size: 0.9rem !important;
  }
  
  p {
    font-size: 0.85rem !important;
  }
}
</style>
