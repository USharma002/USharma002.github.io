---
author: ["Utkarsh Sharma"]
title: "Foundations of Physically Based Differentiable Rendering"
date: "2026-07-23"
description: "An introduction to differentiable rendering techniques for computer graphics and vision"
summary: "Differentiable rendering techniques for computer graphics and vision"
tags: ["Differentiable Rendering", "Computer Graphics"]
categories: ["machine-learning", "computer-vision", "computer-graphics"]
series: ["Notes"]
ShowToc: true
TocOpen: true
math: true
draft: false
---

<style>
html.dark img[src$=".svg"]:not(.no-invert),
body.dark img[src$=".svg"]:not(.no-invert),
[data-theme="dark"] img[src$=".svg"]:not(.no-invert) {
    filter: invert(1) hue-rotate(180deg) brightness(1.2) contrast(1.2) !important;
    transform: translateZ(0);
    backface-visibility: hidden;
}
</style>

## Introduction

{{< figure src="/images/diff-rendering/diff-render.svg" id="fig-diff-render" caption="High-level overview of the differentiable rendering pipeline mapping scene parameters to images and propagating loss gradients back to parameters. (Image by Zhao et al. [[1]](#ref-1))" width="100%" >}}


Differentiable rendering asks a simple question: if a renderer maps scene parameters to an image, can we differentiate that map? If yes, then geometry, materials, lights, and cameras can be optimized from image-space losses such as reconstruction error, perceptual losses, or task-specific objectives.


The difficulty is that rendering is not just a smooth program. It is an integral over paths, visibility changes discontinuously, and Monte Carlo estimators have sampling choices that may themselves depend on the parameters. These notes follow this order: automatic differentiation, why naive AD fails for visibility, then boundary-aware Monte Carlo estimators, and finally the physics-based formulations used in modern differentiable renderers (Mitsuba).

The notes assume basic familiarity with physically based rendering and the rendering equation (see my notes on [3D rendering](/posts/intro-to-rendering/) and on [Monte Carlo path tracing and importance sampling](/posts/neural-importance-sampling-path-tracing/) for background). The goal here is to make the differentiable part clear enough that the papers become much easier to read. I focused on surface transport; participating media and null-collision estimators are treated as a separate advanced topic (will probably make separate notes in future).

<blockquote style="margin: 1.5rem 0; padding: 0.8rem 1.2rem; border-left: 4px solid var(--site-link-color, #1565c0); background: var(--site-blockquote-bg, #f4f6fb); border-radius: 8px;">
  <p><em>Note: Many of the diagrams and visualizations in this post are adapted from the respective original research papers and Delio Vicini's PhD thesis <a href="#ref-2">[2]</a>.</em></p>
  <p style="margin-top: 1rem;">I will be using the following custom differentiable renderer to do simplified implementations throughout this post. <em>(The full code is available on <a href="https://github.com/USharma002/nabla-renderer" title="Nabla Renderer on GitHub">GitHub</a>)</em>:</p>
  <details><summary style="cursor: pointer; font-weight: 600; padding: 4px 0;">Path</summary>
  <div style="padding-left: 1rem; margin-bottom: 8px;">

```python
import torch
from scene import Scene
from camera import Camera
from ray import Ray


class PathTracer:
    """Monte Carlo path tracer."""

    def __init__(self, max_depth=5, num_samples=128):
        self.max_depth = max_depth
        self.num_samples = num_samples

    def sample(self, scene: Scene, camera: Camera):
        """Render via path tracing."""
        accum_L = torch.zeros_like(camera.origins)

        for _ in range(self.num_samples):
            ray = camera.sample()
            β = torch.ones_like(ray.origins)  # Path throughput
            L = torch.zeros_like(ray.origins)  # Accumulated radiance

            for depth in range(self.max_depth):
                si = scene.intersect(ray)

                # Direct emission from light sources
                Le = β * si.emission
                L = L + torch.where(si.is_valid(), Le, 0.0)

                # Flip normal for rays hitting the back face
                shading_n = torch.where((si.n * ray.dirs).sum(-1, keepdim=True) > 0.0, -si.n, si.n)

                # Sample BSDF to get new ray direction and update throughput
                bsdf_wi, bsdf_value, bsdf_pdf = si.bsdf.sample(-ray.dirs, shading_n)

                # Update ray for next bounce
                ray = Ray(si.p + shading_n * 1e-3, bsdf_wi)
                β = torch.where(si.is_valid(), β * bsdf_value / bsdf_pdf, 0.0)

            accum_L += L

        return accum_L / self.num_samples
```

</div></details>
</blockquote>

## Differentiation Methods


### Finite Differences and Simultaneous Perturbation

The simplest approach to gradient computation is the **finite difference (FD)** method. For a scalar function $f: \mathbb{R} \to \mathbb{R}$, the forward difference estimator approximates the derivative at $x$ using a small step size $h > 0$:

$$
f'(x) \approx \frac{f(x + h) - f(x)}{h}
$$

A commonly used variant is the **central difference** method, which provides a significantly better approximation with quadratic truncation error $\mathcal{O}(h^2)$ instead of linear $\mathcal{O}(h)$:

$$
f'(x) \approx \frac{f(x + h) - f(x - h)}{2h}
$$

<div class="paper-fig-row">
  <div>
    {{< figure src="/images/diff-rendering/svgtex/finite-difference.svg" id="fig-finite-difference" caption="(a) Finite Difference" width="100%" >}}
  </div>
  <div>
    {{< figure src="/images/diff-rendering/svgtex/central-difference.svg" id="fig-central-difference" caption="(b) Central Difference" width="100%" >}}
  </div>
</div>

<iframe src="/interactive/diff-render/finite_difference_1d.html" width="100%" height="360px" frameborder="0" style="border:none; width:100%; overflow:hidden;"></iframe>

Finite differences are inherently **biased** because evaluating $f$ at a non-zero step $h$ returns a local spatial average of the true derivative rather than its point value at $x$:

$$
\frac{f(x + h) - f(x - h)}{2h} = \frac{1}{2h} \int_{-h}^{h} f'(x + t) \, \mathrm{d}t = \int_{-\infty}^{\infty} K_h(t - x) \, f'(t) \, \mathrm{d}t,
$$

where $K_h(u) = \frac{1}{2h}\mathbf{1}_{[-h,h]}(u)$ is a rectangular boxcar kernel of width $2h$. Thus, a finite difference returns a local average of $f'$ smoothed over $[-h, h]$.

This blurring can produce inaccurate gradients when $f$ contains high-frequency features or discontinuities. The bias vanishes as $h \to 0$, but infinitely small steps are numerically fragile: in floating-point arithmetic, catastrophic cancellation degrades precision, and in Monte Carlo rendering, small differences become overwhelmed by stochastic sampling noise.

It is straightforward to apply finite differences to a renderer by generating the image once with the original parameter and once with the perturbed parameter. With a Monte Carlo renderer, though, the evaluation of $f$ is noisy, and if $f(x + h)$ and $f(x)$ are evaluated independently, the FD estimator needs an enormous number of samples to converge. Using **Common Random Numbers (CRN)** (seeding both evaluations with identical random number generator streams) resolves this: the Monte Carlo noise in $f(x+h)$ and $f(x)$ becomes strongly correlated, so a significant portion of the variance cancels out in the difference.

Fundamentally, finite differences do not scale to functions with many input parameters: the number of evaluations grows linearly with the number of parameters. For inverse rendering with a scene parameter vector $\mathbf{x} = (x_1, \dots, x_n)^T \in \mathbb{R}^n$ (such as meshes, textures, and volumes with millions of degrees of freedom), central differences would require rendering the image $2n$ times per gradient step ($f(x_1, \dots, x_i \pm h, \dots, x_n)$ for every parameter $i$). This is computationally impractical. An alternative is **Simultaneous Perturbation Stochastic Approximation (SPSA)**, which estimates high-dimensional gradients by randomly offsetting all parameters at once.

For $f: \mathbb{R}^n \to \mathbb{R}$, SPSA estimates the gradient vector using only **two function evaluations**, regardless of the dimension $n$:

$$
\hat{\mathbf{g}}(\mathbf{x}) \approx \frac{f(\mathbf{x} + h \cdot \boldsymbol{\Delta}) - f(\mathbf{x} - h \cdot \boldsymbol{\Delta})}{2h} \cdot \boldsymbol{\Delta}^{-1}
$$

where $\boldsymbol{\Delta}^{-1} = (\Delta_1^{-1}, \dots, \Delta_n^{-1})^T$ denotes component-wise inversion, so each gradient component is estimated as:

$$
\hat{g}_i(\mathbf{x}) = \frac{f(\mathbf{x} + h \cdot \boldsymbol{\Delta}) - f(\mathbf{x} - h \cdot \boldsymbol{\Delta})}{2h \, \Delta_i}
$$

The random perturbation vector $\boldsymbol{\Delta}$ has entries drawn independently from a mean-zero, symmetric distribution with bounded inverse moments, in practice, almost always a **Rademacher distribution** (each entry $\Delta_i = \pm 1$ with equal probability). A Gaussian $\boldsymbol{\Delta}$ cannot be used here: its probability density is non-zero at $0$, so $\Delta_i^{-1}$ has infinite variance and the estimator blows up.

<iframe src="/interactive/diff-render/spsa.html" width="100%" height="540px" frameborder="0" style="border:none; width:100%; overflow:hidden;"></iframe>

While SPSA requires only two function evaluations per step regardless of input dimensionality, it introduces additional stochastic direction variance into the gradient estimates. This requires careful tuning of the step size $h$ to achieve good convergence. Consequently, derivative-free methods cannot compete with gradient descent using true infinitesimal gradients computed via automatic differentiation.



<div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin: 1.5rem 0; text-align: center;">
  <div>
    {{< figure src="/images/diff-rendering/cbox/base_render.png" caption="Cbox Initial Render" width="100%" >}}
  </div>
  <div>
    {{< figure src="/images/diff-rendering/cbox/perturbed_translated_render.png" caption="Perturbed Render (Translated)" width="100%" >}}
  </div>
  <div>
    {{< figure src="/images/diff-rendering/cbox/fd_translated_gradient_map.png" caption="Finite Difference Gradient (Translation)" width="100%" >}}
  </div>
</div>

<blockquote style="margin: 1.5rem 0; padding: 0.8rem 1.2rem; border-left: 4px solid var(--site-link-color, #1565c0); background: var(--site-blockquote-bg, #f4f6fb); border-radius: 8px;">
<details>
<summary style="cursor: pointer; font-weight: 600;">Code: Generating cbox translation gradient via Finite Difference</summary>
<div style="margin-top: 1rem;">

```python
scene_path = 'scenes/cbox/cbox_bunny.xml'
if not os.path.exists(scene_path): scene_path = 'scenes/cbox/scene.xml'
scene, cam, _ = load_scene_from_xml(scene_path, device=device, override_res=512)
img_base = render_crn(scene, cam, integrator_fd).cpu().numpy()
mesh = scene.get_mesh("bunny")

h = 0.01
mesh.translate([h, 0.0, 0.0])
img_pert = render_crn(scene, cam, integrator_fd).cpu().numpy()
mesh.translate([-h, 0.0, 0.0])

fd_grad = np.mean((img_pert - img_base) / h, axis=-1)
plot_fd(img_base, img_pert, fd_grad, "X-shift", h, vmin=-25, vmax=25)
```
</div>
</details>
</blockquote>

<div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin: 1.5rem 0; text-align: center;">
  <div>
    {{< figure src="/images/diff-rendering/cbox/base_render.png" caption="Cbox Initial Render" width="100%" >}}
  </div>
  <div>
    {{< figure src="/images/diff-rendering/cbox/perturbed_albedo_render.png" caption="Perturbed Render (Albedo)" width="100%" >}}
  </div>
  <div>
    {{< figure src="/images/diff-rendering/cbox/fd_albedo_gradient_map.png" caption="Finite Difference Gradient (Albedo)" width="100%" >}}
  </div>
</div>

<blockquote style="margin: 1.5rem 0; padding: 0.8rem 1.2rem; border-left: 4px solid var(--site-link-color, #1565c0); background: var(--site-blockquote-bg, #f4f6fb); border-radius: 8px;">
<details>
<summary style="cursor: pointer; font-weight: 600;">Code: Generating cbox albedo gradient via Finite Difference</summary>
<div style="margin-top: 1rem;">

```python
scene_path = 'scenes/cbox/cbox_bunny.xml'
if not os.path.exists(scene_path): scene_path = 'scenes/cbox/scene.xml'
scene, cam, _ = load_scene_from_xml(scene_path, device=device, override_res=512)
img_base = render_crn(scene, cam, integrator_fd).cpu().numpy()
mesh = scene.get_mesh("bunny")

h = 0.1
mesh.albedo += torch.tensor([h, 0.0, 0.0], device=device)
img_pert = render_crn(scene, cam, integrator_fd).cpu().numpy()
mesh.albedo -= torch.tensor([h, 0.0, 0.0], device=device)

fd_grad = np.mean((img_pert - img_base) / h, axis=-1)
plot_fd(img_base, img_pert, fd_grad, "Albedo", h, vmin=-0.5, vmax=0.5)
```
</div>
</details>
</blockquote>


<div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin: 1.5rem 0; text-align: center;">
  <div>
    {{< figure src="/images/diff-rendering/base_render.png" caption="Teapot Initial Render" width="100%" >}}
  </div>
  <div>
    {{< figure src="/images/diff-rendering/perturbed_roughness_render.png" caption="Perturbed Render (Roughness)" width="100%" >}}
  </div>
  <div>
    {{< figure src="/images/diff-rendering/fd_roughness_gradient_map.png" caption="Gradient w.r.t Roughness (Interior Integral)" width="100%" >}}
  </div>
</div>

<blockquote style="margin: 1.5rem 0; padding: 0.8rem 1.2rem; border-left: 4px solid var(--site-link-color, #1565c0); background: var(--site-blockquote-bg, #f4f6fb); border-radius: 8px;">
<details>
<summary style="cursor: pointer; font-weight: 600;">Code: Generating roughness gradient</summary>
<div style="margin-top: 1rem;">

```python
scene_path = 'scenes/teapot/teapot.xml'
if not os.path.exists(scene_path): scene_path = 'scenes/teapot/scene.xml'
scene, cam, _ = load_scene_from_xml(scene_path, device=device, override_res=512)
img_base = render_crn(scene, cam, integrator_fd).cpu().numpy()
mesh = scene.get_mesh("teapot")

h = 0.1
mesh.roughness += torch.tensor([h], device=device)
img_pert = render_crn(scene, cam, integrator_fd).cpu().numpy()
mesh.roughness -= torch.tensor([h], device=device)

fd_grad = np.mean((img_pert - img_base) / h, axis=-1)
plot_fd(img_base, img_pert, fd_grad, "Roughness", h, vmin=-25, vmax=25)
```
</div>
</details>
</blockquote>

For a handful of parameters, finite differences are good enough to drive an optimization. The animation below recovers the position of a cube by gradient descent on a pixel-wise MSE loss against a target render, with the gradient estimated by finite differences at every iteration. The FD gradient image (third panel) is concentrated along the cube's silhouette and shadow, which is exactly where the image changes when the geometry moves. Keep this in mind for the visibility discussion below.

{{< figure src="/images/diff-rendering/cube_optimization_fd.gif" id="fig-cube-opt" caption="Finite-difference optimization of a cube's position. Left to right: current render, per-pixel squared error against the target, FD gradient image, and MSE loss per iteration." width="100%" >}}

### Automatic Differentiation

Instead of approximating derivatives with finite differences or deriving a large formula by hand, we can use *automatic differentiation* (AD). AD runs the original computation as a sequence of simple operations and applies the chain rule to each operation. For two scalar functions, the chain rule is:
$$
\frac{d}{dx}g(f(x)) = g'(f(x))f'(x).
$$

For vector-valued functions, the same rule becomes a product of Jacobian matrices.
$$
\partial_{\mathbf{x}} [g(f(\mathbf{x}))] = \mathbf{J}_g(f(\mathbf{x})) \mathbf{J}_f(\mathbf{x}),
$$

AD evaluates the required Jacobian products without constructing the full matrices.

{{< figure src="/images/diff-rendering/svgtex/auto-diff.svg" id="fig-auto-diff-graph" caption="Example computation graph corresponding to the expression $x^2 \sin(2xy)$. The edge weights are the derivative of the operation applied to the input node." width="100%" >}}

This evaluates the chain rule without finite-difference truncation error, though the computation remains subject to ordinary floating-point roundoff. Automatic differentiation was introduced between the 1950s and 1970s and later became widely used for neural network training. The following overview focuses on the parts that matter for inverse rendering. A good resource on the implementation of this concept by Andrej Karpathy can be found on YouTube [here](https://www.youtube.com/watch?v=VMj-3S1tku0).

**Computation graphs.** The central idea is to view a computation as a *graph* of operations. The individual operations are nodes, and the derivatives of individual steps are assigned to the graph's edges. For example, consider:

$$
\begin{equation}
x^2 \sin(2xy) \label{eq:forward-mode}
\end{equation}
$$

In a computer program, the evaluation of this expression could be implemented as a sequence of steps:
```python
a = 2 * x
b = a * y
c = sin(b)
d = x * x
e = d * c
```

The corresponding computation graph is shown in {{< figref "fig-auto-diff-graph" >}}. Each edge stores a *local derivative*. For example, because $b=ay$, the edge from $a$ to $b$ has derivative $\partial b/\partial a=y$. AD combines these local derivatives to obtain the derivative of the final output. The ordinary evaluation of the function is called the *primal* computation, and the saved operations are often called a *tape* or *Wengert tape*.


#### Forward-mode Differentiation

A key choice in AD algorithms is the *directionality* of the gradient computation. **Forward mode** starts at one input and carries its derivative toward the outputs. If the computation has a single differentiable input variable, but many outputs, it is efficient to evaluate gradients from the variable to the output in the forward direction. 

For a chosen input $x$, forward mode computes $\partial v/\partial x$ for every variable $v$ in the graph. For $\mathbf{y}=f(\mathbf{x})$, the derivatives of the outputs follow from those of the inputs through a *Jacobian-vector product* (JVP):
$$
\frac{\partial \mathbf{y}}{\partial x} = \mathbf{J}_f \frac{\partial \mathbf{x}}{\partial x}.
$$

To differentiate with respect to $x$, we first set $\partial x/\partial x = 1$ and $\partial y/\partial x = 0$, and then traverse the graph from left to right, in each step multiplying the derivative value by the stored edge weights. Every later $\partial v/\partial x$ is computed alongside its ordinary primal value $v$.

The interactive simulation below first computes the derivative of the output $e$ with respect to $x$, then repeats the sweep for $y$:

{{< step-slider animate="false" >}}

- image: "/images/diff-rendering/svgtex/forward_ad/step-01svg.svg"
  title: "Initialize Primal"
  description: |
    <div class="eq-stack">
    We start with input values $x=2, y=3$ and compute the forward pass.
    </div>

- image: "/images/diff-rendering/svgtex/forward_ad/step-02svg.svg"
  description: |
    <div class="eq-stack">
      Set $\partial x/\partial x=1$ and $\partial y/\partial x=0$ to start the derivative with respect to $x$.
    </div>

- image: "/images/diff-rendering/svgtex/forward_ad/step-03svg.svg"
  description: |
    <div class="eq-stack">
                $\displaystyle \frac{\partial a}{\partial x}=\frac{\partial x}{\partial x} \cdot 2 = 1(2)=2$.
    </div>

- image: "/images/diff-rendering/svgtex/forward_ad/step-04svg.svg"
  description: |
    <div class="eq-stack">
      $\displaystyle \frac{\partial b}{\partial x}=\frac{\partial a}{\partial x} \cdot y+a \cdot \frac{\partial y}{\partial x}=2(3)+4(0)=6$.
    </div>

- image: "/images/diff-rendering/svgtex/forward_ad/step-05svg.svg"
  description: |
    <div class="eq-stack">
                $\displaystyle \frac{\partial c}{\partial x}=\frac{\partial b}{\partial x} \cdot \cos(b)=6\cos(12)\approx5.06$.
    </div>

- image: "/images/diff-rendering/svgtex/forward_ad/step-06svg.svg"
  description: |
    <div class="eq-stack">
                $\displaystyle \frac{\partial d}{\partial x}=\frac{\partial x}{\partial x} \cdot 2x=1(4)=4$.
    </div>

- image: "/images/diff-rendering/svgtex/forward_ad/step-07svg.svg"
  description: |
    <div class="eq-stack">
                $\displaystyle \frac{\partial e}{\partial x}=\frac{\partial c}{\partial x} \cdot d+c \cdot \frac{\partial d}{\partial x} \approx 5.06(4)+(-0.54)(4)=18.11$.
    </div>

- image: "/images/diff-rendering/svgtex/forward_ad/step-08svg.svg"
  description: |
    <div class="eq-stack">
        To compute the derivative with respect to $y$, reset the gradients and run the graph again.
    </div>

- image: "/images/diff-rendering/svgtex/forward_ad/step-09svg.svg"
  description: |
    <div class="eq-stack">
                Set $\partial x/\partial y=0$ and $\partial y/\partial y=1$ to start the derivative with respect to $y$.
    </div>

- image: "/images/diff-rendering/svgtex/forward_ad/step-10svg.svg"
  description: |
    <div class="eq-stack">
                $\displaystyle \frac{\partial a}{\partial y}=\frac{\partial x}{\partial y} \cdot 2=0$.
    </div>

- image: "/images/diff-rendering/svgtex/forward_ad/step-11svg.svg"
  description: |
    <div class="eq-stack">
                $\displaystyle \frac{\partial b}{\partial y}=\frac{\partial a}{\partial y} \cdot y+a \cdot \frac{\partial y}{\partial y}=0(3)+4(1)=4$.
    </div>

- image: "/images/diff-rendering/svgtex/forward_ad/step-12svg.svg"
  description: |
    <div class="eq-stack">
                $\displaystyle \frac{\partial c}{\partial y}=\frac{\partial b}{\partial y} \cdot \cos(b)=4\cos(12)\approx3.38$.
    </div>

- image: "/images/diff-rendering/svgtex/forward_ad/step-13svg.svg"
  description: |
    <div class="eq-stack">
                $\displaystyle \frac{\partial d}{\partial y}=\frac{\partial x}{\partial y} \cdot 2x=0$.
    </div>

- image: "/images/diff-rendering/svgtex/forward_ad/step-14svg.svg"
  description: |
    <div class="eq-stack">
                $\displaystyle \frac{\partial e}{\partial y}=\frac{\partial c}{\partial y} \cdot d+c \cdot \frac{\partial d}{\partial y}=3.38(4)+0=13.50$.
    </div>

{{< /step-slider >}}

Each forward sweep gives the derivative with respect to one chosen input. At the end of a sweep, the output holds its derivative with respect to the seeded input, $\partial e/\partial x$ or $\partial e/\partial y$. Forward mode never explicitly computes and stores the full Jacobian $\mathbf{J}_f$ of the program, but its cost grows with the number of inputs because the graph must be traversed again for each one. 

Forward-mode differentiation can be formalized by using *dual numbers*. Similar to a complex number, a dual number $a + \epsilon b$ stores a real part $a$ and a dual part $b$. The symbol $\epsilon$ satisfies $\epsilon^2 = 0$ and hence the product of two dual numbers is:
$$
(a + \epsilon b)(c + \epsilon d) = ac + (ad + bc)\epsilon.
$$
The first part, $ac$, is the ordinary product. The coefficient of $\epsilon$, $ad+bc$, is exactly the product rule for its derivative. For a function $f$, we can use a Taylor expansion around $a$ to see that $f(a+\epsilon b)=f(a)+\epsilon b f'(a)$. All higher-order terms contain a factor $\epsilon^2$ and vanish. Therefore, we can compute both the used edge weights and their application to the gradient variables alongside the primal computation.

The main issue with forward-mode differentiation is that the entire derivative computation needs to be carried out separately for *each* input variable. Similar to finite differences, this does not scale to the large number of parameters encountered in inverse rendering.

#### Forward AD Code Example

Here is the code for the above example using operator overloading for dual numbers:

```python
import math

class Dual:
    def __init__(self, real, dual):
        self.real = real
        self.dual = dual

    def __add__(self, other):
        # Handle addition with a normal scalar number
        other_real = other.real if isinstance(other, Dual) else other
        other_dual = other.dual if isinstance(other, Dual) else 0.0
        return Dual(self.real + other_real, self.dual + other_dual)

    def __mul__(self, other):
        # Handle multiplication with a normal scalar number
        other_real = other.real if isinstance(other, Dual) else other
        other_dual = other.dual if isinstance(other, Dual) else 0.0

        # (a + eb) * (c + ed) = (ac) + (ad + bc)e
        real = self.real * other_real
        dual = self.real * other_dual + self.dual * other_real
        return Dual(real, dual)

    def __rmul__(self, other):
        # Allows us to do 2 * Dual(...)
        return self.__mul__(other)

    def __repr__(self):
        return f"Dual(val={self.real:.4f}, grad={self.dual:.4f})"

# We define a custom sine function using the dual number Taylor expansion:
# sin(a + eb) = sin(a) + eb * cos(a)
def dual_sin(x):
    if isinstance(x, Dual):
        return Dual(math.sin(x.real), x.dual * math.cos(x.real))
    return math.sin(x)


x = Dual(2.0, dual=1.0) # Seed the derivative here!
y = Dual(3.0, dual=0.0)

# The forward pass
a = 2 * x
b = a * y
c = dual_sin(b)
d = x * x
e = d * c

print("Result:", e)
# Output: Result: Dual(val=-2.1463, grad=18.1062)
```

#### Reverse-mode Differentiation
The solution to the forward-mode scaling limitation is to traverse the computation graph in *reverse* order. Given a sequence of operations, **reverse-mode** AD will start by evaluating the chain rule for the last operation and proceed toward the input of the algorithm.

Reverse mode fixes one output $e$ and computes $\partial e/\partial v$ for every variable $v$ in the graph. This quantity is called the **adjoint** of $v$. For $\mathbf{y}=f(\mathbf{x})$, the adjoints of the inputs follow from those of the outputs through a *vector-Jacobian product* (VJP):
$$
\frac{\partial e}{\partial \mathbf{x}} = \mathbf{J}_f^T \frac{\partial e}{\partial \mathbf{y}},
$$
with the gradients written as column vectors. The rendering papers discussed later write $\delta\mathbf{y}$ for the adjoint of $\mathbf{y}$. For a single variable $v$, this is a sum over every node $w$ that uses $v$ directly:
$$
\frac{\partial e}{\partial v} = \sum_{w} \frac{\partial e}{\partial w}\,\frac{\partial w}{\partial v}.
$$
The first factor is already known from the previous step, and the second is the local derivative on the edge from $v$ to $w$.

The advantage of this evaluation order is that the gradient computation no longer needs to be duplicated for each input variable. A single reverse traversal computes the gradients for all inputs that affect the chosen output, which is why reverse mode (also known as **backpropagation**) is effective for optimization problems with millions of parameters.

For the graph $a=2x$, $b=ay$, $c=\sin(b)$, $d=x^2$, and $e=dc$, the complete reverse pass is:

$$
\begin{aligned}
\frac{\partial e}{\partial e} &= 1, \\[4pt]
\frac{\partial e}{\partial d} &= c, \qquad \frac{\partial e}{\partial c} = d, \\[4pt]
\frac{\partial e}{\partial b} &= \frac{\partial e}{\partial c}\,\frac{\partial c}{\partial b} = \frac{\partial e}{\partial c} \cdot \cos(b), \\[4pt]
\frac{\partial e}{\partial a} &= \frac{\partial e}{\partial b}\,\frac{\partial b}{\partial a} = \frac{\partial e}{\partial b} \cdot y, \\[4pt]
\frac{\partial e}{\partial y} &= \frac{\partial e}{\partial b}\,\frac{\partial b}{\partial y} = \frac{\partial e}{\partial b} \cdot a, \\[4pt]
\frac{\partial e}{\partial x} &= \frac{\partial e}{\partial d}\,\frac{\partial d}{\partial x} + \frac{\partial e}{\partial a}\,\frac{\partial a}{\partial x} = \frac{\partial e}{\partial d} \cdot 2x + \frac{\partial e}{\partial a} \cdot 2.
\end{aligned}
$$

$\partial e/\partial x$ has two terms because $x$ reaches $e$ through both $d$ and $a$. $\partial e/\partial y$ uses $\partial e/\partial b$, not $\partial e/\partial a$, because $y$ enters the graph only through $b = ay$.

Reverse mode is generally more difficult to implement than forward mode. Since it propagates gradients *opposite* to the primal program's computation order, it requires storing some of the edge weights of the computation graph in memory to be able to run efficiently. 

If we naïvely implemented reverse-mode AD without storing any edge weights, each gradient step would require re-running the primal computation up to the current node. This quadratic complexity is unusable in practice. Conversely, storing the entire graph can easily exceed system memory. The standard remedy is **checkpointing**, where the program state is only stored at a sparse set of points. As we will see, even checkpointing is often insufficient for physically-based differentiable rendering, requiring more specialized solutions.

{{< step-slider animate="false" >}}

- image: "/images/diff-rendering/svgtex/backward_ad/step-01svg.svg"
  title: "Primal Result"
  description: |
    <div class="eq-stack">
    We first compute the primal result $e = -2.15$ in a forward pass.
    </div>

- image: "/images/diff-rendering/svgtex/backward_ad/step-02svg.svg"
  description: |
    <div class="eq-stack">
                Set the output adjoint $\partial e/\partial e=1$.
    </div>

- image: "/images/diff-rendering/svgtex/backward_ad/step-03svg.svg"
  description: |
    <div class="eq-stack">
                $\displaystyle \frac{\partial e}{\partial c}=d=4$ and $\displaystyle \frac{\partial e}{\partial d}=c\approx-0.54$.
    </div>

- image: "/images/diff-rendering/svgtex/backward_ad/step-04svg.svg"
  description: |
    <div class="eq-stack">
                $\displaystyle \frac{\partial e}{\partial b}=\frac{\partial e}{\partial c} \cdot \cos(b)=4\cos(12)\approx3.38$.
    </div>

- image: "/images/diff-rendering/svgtex/backward_ad/step-05svg.svg"
  description: |
    <div class="eq-stack">
                $\displaystyle \frac{\partial e}{\partial a}=\frac{\partial e}{\partial b} \cdot y\approx10.13$ and $\displaystyle \frac{\partial e}{\partial y}=\frac{\partial e}{\partial b} \cdot a\approx13.50$.
    </div>

- image: "/images/diff-rendering/svgtex/backward_ad/step-06svg.svg"
  description: |
    <div class="eq-stack">
                Since $x$ affects both $a=2x$ and $d=x^2$, add both contributions: $\displaystyle \frac{\partial e}{\partial x}=\frac{\partial e}{\partial d} \cdot 2x + \frac{\partial e}{\partial a} \cdot 2\approx18.11$.
    </div>

{{< /step-slider >}}

#### Backward AD Code Example

```python
import math

class Var:
    def __init__(self, val, _children=()):
        self.val = val
        self.grad = 0.0
        # Store the edges of the DAG
        self._prev = set(_children)
        self._backward = lambda: None

    def __mul__(self, other):
        other = other if isinstance(other, Var) else Var(other)
        # Pass (self, other) as children to the new output node
        out = Var(self.val * other.val, (self, other))

        def _backward():
            self.grad += other.val * out.grad
            other.grad += self.val * out.grad
        out._backward = _backward

        return out

    def __rmul__(self, other):
        return self * other

    def backward(self):
        # 1. Topological sort using DFS
        topo = []
        visited = set()

        def build_topo(v):
            if v not in visited:
                visited.add(v)
                for child in v._prev:
                    build_topo(child)
                topo.append(v)

        build_topo(self)

        # 2. Seed the output gradient
        self.grad = 1.0

        # 3. Apply chain rule to the sorted graph in reverse
        for node in reversed(topo):
            node._backward()

    def __repr__(self):
        return f"Var(val={self.val:.4f}, grad={self.grad:.4f})"

def var_sin(x):
    # Pass (x,) as the child
    out = Var(math.sin(x.val), (x,))

    def _backward():
        x.grad += math.cos(x.val) * out.grad
    out._backward = _backward

    return out


x = Var(2.0)
y = Var(3.0)

# Forward pass builds the DAG automatically in the background
a = 2 * x
b = a * y
c = var_sin(b)
d = x * x
e = d * c

# A single call handles the DFS and the entire backward pass
e.backward()

print("Result e:", e)
print("Grad x:", x)
print("Grad y:", y)

# Output:
# Result e: Var(val=-2.1463, grad=1.0000)
# Grad x: Var(val=2.0000, grad=18.1062)
# Grad y: Var(val=3.0000, grad=13.5017)
```

Reverse mode is what makes optimizing *millions* of parameters practical. As a preview of where these notes end up, the example below optimizes every texel of a sphere's texture at once. The optimization starts from a Mars texture and targets a render of the same scene with an Earth texture. The loss is pixel-wise MSE, the optimizer is Adam, and the gradients come from Path Replay Backpropagation ([introduced later](#path-replay-backpropagation-vicini-et-al-2021)) in the Nabla renderer.

<div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin: 1.5rem 0; text-align: center; align-items: end;">
  <div>
    {{< figure src="/images/diff-rendering/planets/initial_render.png" caption="Initial Render" width="100%" >}}
  </div>
  <div>
    {{< figure src="/images/diff-rendering/planets/render_timelapse.gif" caption="Optimization Process" width="100%" >}}
  </div>
  <div>
    {{< figure src="/images/diff-rendering/planets/target_render.png" caption="Target Render" width="100%" >}}
  </div>
</div>

{{< figure src="/images/diff-rendering/planets/texture_timelapse.gif" id="fig-texture-opt" caption="The texture being optimized (the actual parameters). Only the rendered image is compared to the target; the texture is recovered through the gradients." width="100%" >}}

## Why is Differentiable Rendering Difficult?

**Naively applying automatic differentiation to a Monte Carlo path tracer does not, in general, produce correct gradients.**

As the SIGGRAPH 2020 course notes on physically based differentiable rendering put it:
> *"Naïve combination of integral discretization and automatic differentiation does not compute the correct derivatives that converge in the limit."* [[1]](#ref-1)

There are two distinct reasons this happens, and we will look at both in turn: the integrand can be discontinuous in the parameter we are differentiating (the classic visibility problem), or the sampling process used to evaluate the integral can itself depend on that parameter.

### The Illegal Swap

The core of the issue lies in the interchange of the derivative and the integral. In calculus, we often assume that:
$$\frac{d}{d\pi}\int f(x,\pi)\,dx = \int \frac{\partial f}{\partial \pi}(x,\pi)\,dx$$

However, this interchange is only valid under regularity conditions that justify differentiating under the integral sign, such as a suitable integrable bound on $\partial_\pi f$. Parameter-dependent jumps violate these conditions. In rendering, this frequently happens because of **visibility**: when an object moves, the color changes discontinuously across a moving boundary.

### Example 1: Distributional Parameters

When a proposal distribution depends on the differentiated parameter, there are two valid viewpoints: detach both the generated sample and its density, or differentiate both through a parameter-independent primary sample. To compare them, consider estimating the derivative of an integral over an infinite domain.

<div style="display: grid; grid-template-columns: 1fr auto 1fr; gap: 1.5rem; align-items: start; margin: 2rem 0; border: 1px solid var(--border); border-radius: 12px; background: var(--code-bg); padding: 1.25rem; box-shadow: 0 4px 20px rgba(0,0,0,0.15); overflow: hidden;">
<div>
<h4 style="margin-top: 0; color: var(--secondary); font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.08rem; border-bottom: 1px solid var(--border); padding-bottom: 0.5rem; margin-bottom: 0.75rem;">Detached (Unbiased)</h4>

<p style="font-size: 0.82rem; margin: 0 0 0.5rem;">Estimate \(\displaystyle\frac{d}{d\lambda} \int_0^\infty f(\lambda, x)\, dx = \int_0^\infty \frac{\partial f}{\partial \lambda}(\lambda, x)\, dx\)<br>\(\displaystyle\qquad = \mathbb{E}_{x \sim \text{Exp}[\lambda]}\!\left[\frac{\partial_\lambda f(\lambda, x)}{p(x,\lambda)}\right]\)</p>

<p style="font-size: 0.82rem; margin: 0.75rem 0 0.4rem;">(Single-sample) Monte Carlo estimator:</p>
<ul style="font-size: 0.82rem; margin: 0; padding-left: 1.2rem;">
<li>Draw \(x \sim \text{Exp}[\lambda]\) &nbsp;<span style="color: #888; font-size: 0.78rem;">\(x\) has zero gradient</span></li>
<li>\(f' \leftarrow \frac{\partial f}{\partial \lambda}(\lambda, x)\)</li>
<li>\(p \leftarrow \lambda e^{-\lambda x}\) &nbsp;<span style="color: #888; font-size: 0.78rem;">\(p\) is NOT differentiated</span></li>
<li><strong>Return \(f'/p\)</strong></li>
</ul>
</div>

<div style="width: 1px; background: var(--border); align-self: stretch;"></div>

<div>
<h4 style="margin-top: 0; color: var(--secondary); font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.08rem; border-bottom: 1px solid var(--border); padding-bottom: 0.5rem; margin-bottom: 0.75rem;">Attached (Unbiased)</h4>

<p style="font-size: 0.82rem; margin: 0 0 0.5rem;">Estimate \(\displaystyle\frac{d}{d\lambda} \int_0^\infty f(\lambda, x)\, dx = \int_0^1 \frac{\partial}{\partial \lambda} \frac{f\big(\lambda, x(\xi,\lambda)\big)}{\lambda \xi}\, d\xi\)<br>with \(x(\xi,\lambda) = -\log(\xi)/\lambda\)</p>

<p style="font-size: 0.82rem; margin: 0.75rem 0 0.4rem;">(Single-sample) Monte Carlo estimator:</p>
<ul style="font-size: 0.82rem; margin: 0; padding-left: 1.2rem;">
<li>Draw \(\xi \sim U[0,1)\)</li>
<li>\(x \leftarrow -\log(\xi)/\lambda\) &nbsp;<span style="color: #888; font-size: 0.78rem;">\(x\) has nonzero gradient</span></li>
<li>\(f \leftarrow f(\lambda, x)\)</li>
<li>\(p \leftarrow \lambda e^{-\lambda x}\) &nbsp;<span style="color: #888; font-size: 0.78rem;"># \(p = \lambda\xi\)</span></li>
<li><strong>Return \(\partial(f/p)/\partial\lambda\)</strong> &nbsp;<span style="color: #888; font-size: 0.78rem;">\(f\) and \(p\) both differentiated</span></li>
</ul>
</div>
</div>

<div style="margin: 0 auto 2rem; padding: 0.75rem 1.25rem; border: 2px solid var(--border); border-radius: 8px; text-align: center; max-width: 460px; font-size: 0.9rem;">
Either detach both the <em>sample</em> and <em>pdf</em>, or differentiate both consistently.
</div>

**Why are both correct?** In the detached case, $x$ and the evaluated density are constants during differentiation, so

$$
\mathbb E_{x\sim p(\cdot,\lambda)}
\left[\frac{\partial_\lambda f(\lambda,x)}{p(x,\lambda)}\right]
=\int_0^\infty \partial_\lambda f(\lambda,x)\,\mathrm dx.
$$

The attached case instead draws $\xi$ from a parameter-independent uniform distribution and differentiates the complete transformed weight. It estimates the same derivative but can have different variance.

**What goes wrong when the two are mixed?** Suppose we detach the sample $x$ but still let AD differentiate the density in the denominator, i.e. we return $\partial_\lambda \big[ f(\lambda,x)/p(x,\lambda) \big]$ with $x$ held fixed. Using $p\,\partial_\lambda(1/p) = -\partial_\lambda \log p$, its expectation is

$$
\mathbb E_{x\sim p}\!\left[\partial_\lambda \frac{f(\lambda,x)}{p(x,\lambda)}\right]
= \underbrace{\int_0^\infty \partial_\lambda f(\lambda,x)\,\mathrm dx}_{\text{correct derivative}}
\;\underbrace{-\;\int_0^\infty f(\lambda,x)\,\partial_\lambda \log p(x,\lambda)\,\mathrm dx}_{\text{spurious term}}.
$$

The extra term is a score-function term. It would only be cancelled if the change in *where samples land* were also accounted for, and detaching $x$ throws exactly that information away. As a concrete example, take $f(\lambda, x) = e^{-x}$, which does not depend on $\lambda$ at all, so the true derivative is $0$. With $\partial_\lambda \log p = 1/\lambda - x$, the mixed estimator instead converges to

$$
\int_0^\infty e^{-x}\left(x - \tfrac{1}{\lambda}\right)\mathrm dx = 1 - \frac{1}{\lambda},
$$

which is nonzero for every $\lambda \neq 1$. The renderer would report a gradient for a parameter that has no effect on the image, and averaging more samples does not help.

---

### Example 2: Discontinuities (The Visibility Problem)

For discontinuous integrands, the fundamental challenge is that the derivative and the integral cannot simply be swapped. Standard Monte Carlo sampling "misses" the boundary contribution entirely.

<div style="display: grid; grid-template-columns: 1fr 1fr; gap: 0.75rem; align-items: start; margin: 2rem 0; border: 1px solid var(--border); border-radius: 12px; background: var(--code-bg); padding: 1.25rem; box-shadow: 0 4px 20px rgba(0,0,0,0.15); overflow: hidden;">

<div>
<h4 style="margin-top: 0; color: var(--secondary); font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.08rem; border-bottom: 1px solid var(--border); padding-bottom: 0.5rem; margin-bottom: 0.75rem;">Value Estimator</h4>

<p style="font-size: 0.82rem; margin: 0 0 0.5rem;">Estimate \(\displaystyle\int_0^1 (x < \pi\ ?\ 1 : 0.5)\ dx,\quad 0 < \pi < 1\)</p>

<p style="font-size: 0.82rem; margin: 0.5rem 0 0.4rem;">(Single-sample) Monte Carlo estimator:</p>
<ul style="font-size: 0.82rem; margin: 0; padding-left: 1.2rem;">
<li>Draw \(X \sim U[0, 1)\)</li>
<li><strong>Return</strong> \(X < \pi\ ?\ 1 : 0.5\)</li>
</ul>

<div style="margin-top: 1rem; padding: 0.75rem; background: rgba(0,0,0,0.2); border: 1px solid rgba(255,255,255,0.08); border-radius: 8px;">
<strong style="display: block; margin-bottom: 0.3rem; font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.08rem;">Ground-truth:</strong>
<p style="font-size: 0.82rem; margin: 0;">\(\displaystyle\int_0^1 (x < \pi\ ?\ 1 : 0.5)\ dx = \int_0^\pi dx + \int_\pi^1 0.5\, dx = \frac{1+\pi}{2}\)</p>
</div>
</div>


<div>
<h4 style="margin-top: 0; color: #ff6b6b; font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.08rem; border-bottom: 1px solid var(--border); padding-bottom: 0.5rem; margin-bottom: 0.75rem;">Derivative Estimator</h4>

<p style="font-size: 0.82rem; margin: 0 0 0.5rem;">Estimate \(\displaystyle\frac{d}{d\pi}\int_0^1 (x < \pi\ ?\ 1 : 0.5)\ dx\)</p>

<p style="font-size: 0.82rem; margin: 0.5rem 0 0.4rem;">(Single-sample) Monte Carlo estimator:</p>
<ul style="font-size: 0.82rem; margin: 0; padding-left: 1.2rem;">
<li>Draw \(X \sim U[0, 1)\)</li>
<li><strong>Return</strong> \(\frac{d}{d\pi}(X < \pi\ ?\ 1 : 0.5)\) &nbsp;<span style="color: #ff6b6b;">Zero! (constant)</span></li>
</ul>

<div style="margin-top: 1rem; padding: 0.75rem; background: rgba(0,0,0,0.2); border: 1px solid rgba(255,255,255,0.08); border-radius: 8px;">
<strong style="display: block; margin-bottom: 0.3rem; font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.08rem;">Ground-truth:</strong>
<p style="font-size: 0.82rem; margin: 0;">\(\displaystyle\frac{d}{d\pi} \int_0^1 (x < \pi\ ?\ 1 : 0.5)\ dx = \frac{d}{d\pi}\frac{1+\pi}{2} = \frac{1}{2}\)</p>
</div>
</div>
</div>

**What goes wrong?** The function $f(x, \pi) = (x < \pi\ ?\ 1 : 0.5)$ is a step function: constant everywhere *except* at the single point $x = \pi$, where it jumps. Any random sample $X$ almost surely lands away from that jump, where the derivative with respect to $\pi$ is exactly zero. The gradient information lives entirely at the moving boundary $x = \pi$, which has probability zero of being hit. So our estimator confidently returns zero every single time, while the true answer is $1/2$.

This is precisely the visibility problem in rendering: when a surface edge moves, the boundary between lit and shadowed regions shifts, but standard path tracing samples almost never land exactly on an edge. The gradient signal is invisible to naive AD.

<div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin: 1.5rem 0; text-align: center;">
  <div>
    {{< figure src="/images/diff-rendering/base_render.png" caption="Initial Render $f(x)$" width="100%" >}}
  </div>
  <div>
    {{< figure src="/images/diff-rendering/naive_ad_gradient.png" caption="Naive AD (Zero)" width="100%" >}}
  </div>
  <div>
    {{< figure src="/images/diff-rendering/fd_translated_gradient_map.png" caption="FD Gradient" width="100%" >}}
  </div>
</div>

<blockquote style="margin: 1.5rem 0; padding: 0.8rem 1.2rem; border-left: 4px solid var(--site-link-color, #1565c0); background: var(--site-blockquote-bg, #f4f6fb); border-radius: 8px;">
<details>
<summary style="cursor: pointer; font-weight: 600;">Code: Generating translation gradient via Finite Difference</summary>

<div style="margin-top: 1rem;">

```python
scene_path = 'scenes/teapot/teapot.xml'
if not os.path.exists(scene_path): scene_path = 'scenes/teapot/scene.xml'
scene, cam, _ = load_scene_from_xml(scene_path, device=device, override_res=512)

img_base = render_crn(scene, cam, integrator_fd).cpu().numpy()

mesh = scene.get_mesh("teapot")
h = 0.01
mesh.translate([h, 0.0, 0.0])
img_pert = render_crn(scene, cam, integrator_fd).cpu().numpy()
mesh.translate([-h, 0.0, 0.0])

fd_grad = np.mean((img_pert - img_base) / h, axis=-1)
plot_fd(img_base, img_pert, fd_grad, "X-shift", h, vmin=-25, vmax=25)
```

</div>
</details>
</blockquote>

## Motivating Example: Differentiating Visibility

Consider a simplified rendering problem with two constant-color 2D triangles that can occlude each other. The scene parameters are the six triangle vertices ($12$ numbers) and the two RGB colors ($6$ numbers). Given these 18 values as a vector $\boldsymbol{\pi}$, with vertex parameters $\boldsymbol{\pi}_v$ and color parameters $\boldsymbol{\pi}_c$, we want to generate an image $I(\boldsymbol{\pi})$ and compute $\nabla_{\boldsymbol{\pi}} \mathcal{L}(I(\boldsymbol{\pi}))$ for an image-space loss $\mathcal{L}$.

{{< figure src="/images/diff-rendering/triangles/fig_a_vector.svg" id="fig-triangle-a" caption="The continuous imaging function $m(x, y; \boldsymbol{\pi})$ induced by two constant-color triangles. (Image by Zhao et al. [[1]](#ref-1))" width="100%" >}}

The triangles define an *imaging function* $m(x,y;\boldsymbol{\pi})$ that maps continuous image coordinates to a color according to the visible triangle. Point sampling this discontinuous function at pixel centers aliases its edges:

{{< figure src="/images/diff-rendering/triangles/fig_b_aliased.svg" id="fig-triangle-b" caption="Aliasing caused by evaluating $m(x, y; \boldsymbol{\pi})$ only at pixel centers. (Image by Zhao et al. [[1]](#ref-1))" width="100%" >}}

Instead, each pixel $I_i$ integrates the imaging function against a reconstruction filter $k$ around its center $(x_i,y_i)$:

$$
I_i = \int \int k(x, y)m(x_i + x, y_i + y; \boldsymbol{\pi})\,dx\,dy = \int \int f(x, y; \boldsymbol{\pi})\,dx\,dy.
$$

{{< figure src="/images/diff-rendering/triangles/fig_c_antialiased.svg" id="fig-triangle-antialiased" caption="Antialiasing evaluates a filtered average over each pixel support instead of one center sample. (Image by Zhao et al. [[1]](#ref-1))" width="100%" >}}

The integral changes smoothly as a nondegenerate edge moves, even though its integrand jumps at that edge. We therefore need a differentiation rule that accounts for both changes inside the pixel support and motion of its discontinuity boundary. The next section develops exactly that rule before we return to this scene and implement its gradient.

## Mathematical Preliminaries

### The Leibniz Integral Rule (1D)

The two failure examples and the triangle scene share one root cause: differentiating only the sampled integrand omits motion of parameter-dependent boundaries. The Leibniz rule provides the formula for differentiating an integral whose limits, as well as its integrand, depend on a parameter $\pi$.

> <details>
> <summary style="cursor: pointer;"><strong>Regularity Conditions</strong></summary>
>
> One convenient set of sufficient regularity hypotheses for the Leibniz rule is the following (standard in real analysis; the SIGGRAPH 2020 course notes [[1]](#ref-1) simply assume $f$ is differentiable everywhere in $x$ and $\pi$, and Delio Vicini's PhD Thesis [[2]](#ref-2) assumes a continuous $\partial_\pi f$):
> 1. The integration limits $a(\pi)$ and $b(\pi)$ must be continuously differentiable functions of $\pi$.
> 2. The integrand $f(x, \pi)$ must be **differentiable everywhere** (specifically continuously differentiable, or $\mathcal{C}^1$) with respect to both $x$ and $\pi$ on the integration domain.
> 3. Under a measure-theoretic framework (using Lebesgue integration), the partial derivative $\partial f/\partial \pi$ must be **Lebesgue-integrable** and dominated by a Lebesgue-integrable function (enabling the use of the Lebesgue Dominated Convergence Theorem to swap differentiation and integration in the interior).
>
> Without these hypotheses, for instance if $f$ has interior jump discontinuities that depend on $\pi$, the standard Leibniz rule cannot be applied directly.
> </details>

For a 1D integral of the form $I(\pi) = \int_{a(\pi)}^{b(\pi)} f(x, \pi) dx$ satisfying these conditions, the derivative is:

$$\frac{d}{d\pi} \int_{a(\pi)}^{b(\pi)} f(x, \pi) dx = \underbrace{{\color{#00d1b2}\int_{a(\pi)}^{b(\pi)} \frac{\partial f}{\partial \pi}(x, \pi) dx}}_{\text{Interior Term}} + \underbrace{{\color{#4facfe}f(b(\pi), \pi) \frac{db}{d\pi}} - {\color{#ff6b6b}f(a(\pi), \pi) \frac{da}{d\pi}}}_{\text{Boundary Term}}$$

{{< figure src="/images/diff-rendering/svgtex/leibniz-visual.svg" id="fig-leibniz-visual" caption="Visual decomposition of the Leibniz Integral Rule into interior and boundary components." width="100%" >}}

> <details>
> <summary style="cursor: pointer;">Proof</summary>
>
> We can derive the general Leibniz rule in two steps: first by assuming constant boundaries, and then generalizing to variable boundaries using the multivariable chain rule. *(Notation: in this proof the parameter is written $t$ and listed first, i.e. $f(t, x)$ plays the role of $f(x, \pi)$ above.)*
>
> #### Part 1: Constant Boundaries
> Consider an integral where the limits $a$ and $b$ are constant. We want to find the derivative:
> $$\frac{d}{dt} \int_a^b f(t, x) dx$$
>
> {{< figure src="/images/diff-rendering/svgtex/leibniz-constant.svg" id="fig-leibniz-constant" caption="Visualization of the integral changing with variable $t$ with constant integration limits $a$ and $b$." width="100%" >}}
>
> **Step 1: Expand using the Taylor series**
> We approximate $f(t+\Delta t, x)$ as $f(t, x) + {\color{#00d1b2}\frac{\partial f}{\partial t}\Delta t}$:
> $$\frac{\int_a^b \left( f(t, x) + {\color{#00d1b2}\frac{\partial f}{\partial t}\Delta t} \right) dx - \int_a^b f(t, x) dx}{\Delta t}$$
> {{< figure src="/images/diff-rendering/svgtex/leibniz-constant-components.svg" id="fig-leibniz-constant-components" caption="The difference in the area by evaluating $f(t+\Delta t, x) - f(t, x)$ across the integration interval with change $\Delta t$." width="100%" >}}
> **Step 2: Cancel the original function terms**
> The "old" area $\int f dx$ cancels out with the negative term:
> $$\frac{\cancel{\int_a^b f(t, x) dx} + \int_a^b {\color{#00d1b2}\frac{\partial f}{\partial t}\Delta t} dx - \cancel{\int_a^b f(t, x) dx}}{\Delta t}$$
>
> **Step 3: Cancel the time step $\Delta t$**
> The $\Delta t$ in the numerator and denominator eliminate each other:
> $$\frac{\int_a^b {\color{#00d1b2}\frac{\partial f}{\partial t}\cancel{\Delta t}} dx}{\cancel{\Delta t}} \implies \int_a^b {\color{#00d1b2}\frac{\partial f}{\partial t}} dx$$
>
> **Result (Part 1):**
> For constant boundaries, the derivative of the integral is simply the integral of the derivative:
> $$\frac{d}{dt} \int_a^b f(t, x) dx = \int_a^b {\color{#00d1b2}\frac{\partial f}{\partial t}} dx$$
>
> #### Part 2: Variable Limits
> Now consider the general case where boundaries depend on time: $I(t) = \int_{a(t)}^{b(t)} f(t, x) dx$.
> {{< figure src="/images/diff-rendering/svgtex/leibniz-dependent.svg" id="fig-leibniz-dependent-proof" caption="Visualization of the area under curve changed with change in the variable $\Delta t$ with limits $a(t)$ and $b(t)$" width="100%" >}}
>
> **Step 1: Decompose the integration domain**
> We split the "new" integral $\int_{a+da}^{b+db}$ into the interior $[a,b]$ and the boundary changes:
> $$\frac{{\color{#00d1b2}\int_a^b (f + \frac{\partial f}{\partial t}\Delta t) dx} - {\color{#ff6b6b}\int_a^{a + a'\Delta t} (f + \frac{\partial f}{\partial t}\Delta t) dx} + {\color{#4facfe}\int_b^{b + b'\Delta t} (f + \frac{\partial f}{\partial t}\Delta t) dx} - \int_a^b f dx}{\Delta t}$$
> {{< figure src="/images/diff-rendering/svgtex/leibniz-dependent-components.svg" id="fig-leibniz-dependent-components" caption="The difference in area under curve changed with change in the variable $\Delta t$ with limits $a(t)$ and $b(t)$." width="100%" >}}
>
> **Step 2: Discard higher-order terms ($O(\Delta t^2)$)**
> Terms like $\int \frac{\partial f}{\partial t} \Delta t dx$ in the boundary segments (which have width $\approx \Delta t$) become $\Delta t^2$ and vanish:
> $$\frac{\int_a^b f dx + {\color{#00d1b2}\int_a^b \frac{\partial f}{\partial t}\Delta t dx} - {\color{#ff6b6b}\int_a^{a + a'\Delta t} f dx} + {\color{#4facfe}\int_b^{b + b'\Delta t} f dx} - \int_a^b f dx}{\Delta t}$$
>
> **Step 3: Cancel original function and evaluate boundaries**
> Using the Fundamental Theorem of Calculus (or Mean Value Theorem), the boundary integrals become $f(t, a) a'\Delta t$ and $f(t, b) b'\Delta t$:
> $$\frac{\cancel{\int_a^b f dx} + {\color{#00d1b2}\int_a^b \frac{\partial f}{\partial t}\Delta t dx} - {\color{#ff6b6b}f(t, a)a'\Delta t} + {\color{#4facfe}f(t, b)b'\Delta t} - \cancel{\int_a^b f dx}}{\Delta t}$$
>
> **Step 4: Final Cancellation of $\Delta t$**
> $$\frac{{\color{#00d1b2}\int_a^b \frac{\partial f}{\partial t}\cancel{\Delta t} dx} - {\color{#ff6b6b}f(t, a)a'\cancel{\Delta t}} + {\color{#4facfe}f(t, b)b'\cancel{\Delta t}}}{\cancel{\Delta t}}$$
>
> **Result (Part 2):**
> For variable boundaries, the derivative of the integral includes the boundary movement terms:
> $$\frac{dI}{dt} = {\color{#00d1b2}\int_a^b \frac{\partial f}{\partial t} dx} + {\color{#4facfe}f(t, b) \frac{db}{dt}} - {\color{#ff6b6b}f(t, a) \frac{da}{dt}}$$
>
> **Final Result:**
> Combining both parts, we arrive at the general Leibniz Integral Rule (1D):
> $$\boxed{\frac{d}{d\pi} \int_{a(\pi)}^{b(\pi)} f(x, \pi) dx = \underbrace{{\color{#00d1b2}\int_{a(\pi)}^{b(\pi)} \frac{\partial f}{\partial \pi}(x, \pi) dx}}_{\text{Interior Term}} + \underbrace{{\color{#4facfe}f(b(\pi), \pi) \frac{db}{d\pi}} - {\color{#ff6b6b}f(a(\pi), \pi) \frac{da}{d\pi}}}_{\text{Boundary Term}}}$$
>
> </details>

### Generalization: Reynolds Transport Theorem (3D)

In computer graphics, we deal with 2D images and 3D scenes. The 1D Leibniz rule generalizes to higher dimensions via the **Reynolds Transport Theorem** (RTT).

> <details>
> <summary style="cursor: pointer;"><strong>Regularity Conditions</strong></summary>
>
> As in the 1D case, a convenient sufficient set of regularity assumptions for RTT is (standard in analysis; not spelled out in [[1]](#ref-1) or [[2]](#ref-2)):
> 1. **Differentiability everywhere in the subdomains:** The integrand $f(\mathbf{x}, \pi)$ must be continuously differentiable ($\mathcal{C}^1$) with respect to both $\mathbf{x}$ and $\pi$ *everywhere in the interior* of the domains separated by the boundary/discontinuity surfaces $\Gamma(\pi)$.
> 2. **Lipschitz Continuity:** The boundary motion mapping (the trajectory of boundary points $\mathbf{x}(\pi)$) is Lipschitz continuous, so the boundary velocity field $\partial_\pi \mathbf{x}$ exists almost everywhere.
> 3. **Lebesgue-Integrability:** Both the integrand $f(\mathbf{x}, \pi)$ and the partial derivative $\partial_\pi f(\mathbf{x}, \pi)$ must be Lebesgue-integrable over the respective interior domains.
> </details>

For an integral over a moving domain $X(\pi)$ satisfying these conditions:

$$
\begin{equation}
\frac{d}{d\pi} \int_{X(\pi)} f(\mathbf{x}, \pi)\, \mathrm d\mathbf{x} = \underbrace{{\color{#0f85a5}\int_{X(\pi)} \partial_\pi f(\mathbf{x}, \pi)\, \mathrm d\mathbf{x}}}_{\text{Interior derivative}} + \underbrace{{\color{#e69138}\oint_{\Gamma(\pi)} \Delta f(\mathbf{x}, \pi)\, \langle \partial_\pi \mathbf{x},\, \mathbf{n} \rangle\, \mathrm dS}}_{\text{Boundary derivative}} \label{eq:reynolds-transport-theorem}
\end{equation}
$$

Where:
*   $X(\pi)$ is the **integration domain**, which moves as $\pi$ changes.
*   $\Gamma(\pi)$ is the **full boundary**: the union of the external boundary $\partial X(\pi)$ and
    any internal surfaces where $f$ is discontinuous (e.g. silhouette edges of objects).
*   On an internal interface, $\mathbf{n}$ is a consistently chosen unit normal pointing from the minus side to the plus side; on the external boundary it is outward-facing.
*   $\partial_\pi \mathbf{x}$ is the **velocity** of the boundary: how fast each boundary point moves
    as $\pi$ changes.
*   $\Delta f(\mathbf{x}, \pi) = f^-(\mathbf{x}) - f^+(\mathbf{x})$ is the **jump** in $f$ across
    $\Gamma$, with $f^-$ on the side from which $\mathbf n$ points and $f^+$ on the side toward
    which it points. On an external boundary, take the outside value $f^+$ to be zero.

Note that for points on $\Gamma$ where $f$ is actually continuous, $\Delta f = 0$ and they
contribute nothing to the boundary integral, so it is safe to include more boundary points than
strictly necessary. This matters in practice: when rendering, we do not always know in advance
which edges are true silhouettes, so we can include all triangle edges and let the $\Delta f$
term naturally zero out the non-contributing ones.

This is the key formula for differentiable rendering. It tells us that the standard interior derivative
must be supplemented with the boundary contribution. As we will see, explicit edge sampling evaluates this term
directly; reparameterization and warped-area methods convert it into an equivalent interior estimator.

Continuing [Example 2](#example-2-discontinuities-the-visibility-problem), let's see how this
resolves the failure of naïve AD. The function is:

$$
I(\pi) = \int_0^1 f(x, \pi)\, dx, \quad \text{where } f(x, \pi) = \begin{cases} 1 & \text{if } x < \pi \\ 0.5 & \text{if } x > \pi \end{cases}
$$

{{< figure src="/images/diff-rendering/svgtex/step-function-example.svg" id="fig-step-function-example" caption="Visualization of the step function $f(x, \pi)$ with a discontinuity at $x = \pi$." width="100%" >}}

The discontinuity is at $x = \pi$, so $\Gamma = \{\pi\}$, $\langle \partial_\pi x, \mathbf{n} \rangle = 1$,
and the jump is $\Delta f = f^-(\pi) - f^+(\pi) = 1 - 0.5 = 0.5$. Applying the RTT (here equivalent to the Leibniz rule on $[0,\pi]$ and $[\pi,1]$):

$$
\begin{aligned}
\frac{dI}{d\pi} &= \underbrace{\int_0^1 \partial_\pi f\, dx}_{\text{Interior}} + \underbrace{\Delta f(x, \pi)\, \langle \partial_\pi x,\, \mathbf{n} \rangle}_{\text{Boundary}} \\
&= \int_0^1 0\, dx + [f^-(\pi) - f^+(\pi)] \cdot 1 \\
&= 0 + [1 - 0.5] \cdot 1 \\
&= 0.5
\end{aligned}
$$

This matches the analytic derivative of $I(\pi) = 0.5\pi + 0.5$, confirming $\frac{dI}{d\pi} = 0.5$.
Unlike naive AD, which returns zero by only seeing the interior term, the Leibniz rule correctly
captures the contribution of the moving discontinuity by explicitly accounting for the jump
$\Delta f$ at the boundary.

## Applying the Theory: Two-Triangle Visibility

We now return to the filtered triangle image introduced above. We will not discuss the choice of reconstruction filter $k$ here; the PBRT book provides a detailed treatment of reconstruction filters.

Most renderers, whether real-time, offline, physics-based, differentiable or not, need to deal with the aliasing issue. Most of them solve the antialiasing integral numerically by evaluating the imaging function at sample locations. For a unit-area pixel and uniformly distributed or suitably equidistributed samples, the approximation is:
$$
\begin{equation}
I_i \approx \frac{1}{N}\sum_{j=1}^N f(x_j, y_j; \mathbf{\pi}) \label{eq:discretization}
\end{equation}
$$
where $(x_j, y_j)$ are sample locations within the $i$-th pixel. For a nonuniform density $p$, each summand instead carries the importance weight $f(x_j,y_j)/p(x_j,y_j)$. The naive approach of evaluating at the pixel center can also be seen as a one-point quadrature rule with $N = 1$ that samples only the pixel center (offset $(0,0)$ in the filter coordinates above, or $(0.5, 0.5)$ in pixel-local $[0,1]^2$ coordinates).

We say a discretization is **consistent** if it converges to the integral, i.e., $\lim_{N\rightarrow \infty} \frac{1}{N} \sum_{j=1}^N f(x_j, y_j; \boldsymbol{\pi}) = I_i$ under the unit-area uniform-sampling convention above. The samples need not be stochastic, but a deterministic sequence must still induce the correct integration measure. If the points are sampled uniformly at random, the estimator is **unbiased** when $\mathbb{E}[f(x_j, y_j)] = I_i$.

Integration is not limited to antialiasing. Motion blur integrates over the time for which the shutter is open, defocus blur integrates over the lens aperture, and area-light illumination integrates over the light source. The rendering equation similarly expresses global illumination through recursive integration over light-scattering directions.

Remember that our goal is to differentiate a scalar loss $\mathcal{L}$ with respect to the scene-parameter vector $\boldsymbol{\pi}$. The chain rule gives:

$$
\nabla_{\boldsymbol{\pi}} \mathcal{L}(\mathbf{I}(\boldsymbol{\pi})) = \sum_i \frac{\partial \mathcal{L}}{\partial I_i} \nabla_{\boldsymbol{\pi}} I_i(\boldsymbol{\pi}).
$$

Here, $\partial \mathcal{L}/\partial I_i$ measures how the loss responds to pixel $i$, while $\nabla_{\boldsymbol{\pi}} I_i$ measures how that pixel responds to every scene parameter. For a fixed target image $\hat{I}$, a pixel-wise squared loss is
$$
\mathcal{L}(\boldsymbol{\pi}) = \sum_i \left(I_i(\boldsymbol{\pi})-\hat{I}_i\right)^2.
$$

Its gradient is

$$
\nabla_{\boldsymbol{\pi}} \mathcal{L} = \sum_i 2\left(I_i(\boldsymbol{\pi})-\hat{I}_i\right)\nabla_{\boldsymbol{\pi}} I_i(\boldsymbol{\pi}).
$$

We therefore need the derivative of each pixel color with respect to the scene parameters.

{{< figure src="/images/diff-rendering/svgtex/triangles/2.svg" id="fig-triangle-pixel-support" caption="A pixel support overlapping triangle boundaries. We want the derivative of the filtered pixel color with respect to vertex positions." width="100%" >}}

A common misconception is that a discontinuous visibility function makes the filtered pixel value non-differentiable everywhere. Recall that $I_i$ averages color over the filter support. Away from degenerate events such as topology changes or coincident edges, moving a triangle changes this average smoothly. **The rendering integrand can be discontinuous even when its integral is differentiable.** Rendering was not turned into an integral merely to obtain this property; image formation is already an integration problem, and rendering algorithms are numerical approximations of that integral.

How do we compute the derivatives of an integral? Recall that we wanted to compute the integral numerically (Equation $\eqref{eq:discretization}$). Unfortunately, we cannot just automatically differentiate the numerical integrator as we saw in [Example 2](#example-2-discontinuities-the-visibility-problem). For vertex-position parameters and samples away from edges, naive AD returns a zero derivative almost surely.

{{< figure src="/images/diff-rendering/svgtex/triangles/5.svg" id="fig-triangle-missed-boundary" caption="Samples away from the boundary see a locally constant color, so naive AD returns zero even though the filtered pixel changes." width="100%" >}}

However, the derivative of the integral with respect to a vertex position parameter $\mathbf{\pi}_v$ is not 0.

$$
\frac{\partial I_i}{\partial \pi_v} = \frac{\partial}{\partial \pi_v} \iint f(x, y; \boldsymbol{\pi}) \,\mathrm{d}x\mathrm{d}y \neq \iint \frac{\partial f}{\partial \pi_v}(x, y; \boldsymbol{\pi}) \,\mathrm{d}x\mathrm{d}y \approx \frac{1}{N}\sum_{j=1}^N 0 = 0
$$

This is the same failure mode as [Example 2](#example-2-discontinuities-the-visibility-problem): the discretization and the gradient operator do not commute for discontinuous integrands, since a uniformly placed sample has zero probability of landing exactly on the moving edge where the change actually happens. The fix is also the same: sample the boundary explicitly.

{{< figure src="/images/diff-rendering/svgtex/triangles/6.svg" id="fig-triangle-edge-sampling" caption="Sampling the boundary captures the missing gradient contribution from moving visibility edges." width="100%" >}}

In general, we need to evaluate the Reynolds Transport Theorem (Equation $\eqref{eq:reynolds-transport-theorem}$) for this problem:

{{< figure src="/images/diff-rendering/svgtex/triangles/8.svg" id="fig-reynolds-theorem" caption="The Reynolds Transport Theorem decomposed into interior and boundary derivatives." width="100%" >}}


To intuitively understand the boundary derivative, we can visualize it as calculating the volume of an **infinitesimal boundary wedge** created by the movement of an edge.

For every point on a silhouette edge, as the parameter $\pi$ changes, the edge sweeps out a small parallelogram. The boundary integral accumulates these infinitesimal volumes along the entire discontinuity contour.

We can decompose the integrand into three intuitive geometric components:
1. **Height ($f_- - f_+$):** The difference in pixel color (or radiance) between the two sides of the edge (e.g., transitioning from the occluded blue background to the moving red foreground).
2. **Width ($n \cdot v$):** The distance the edge moves, projected along the normal direction $n$. Movement parallel to the edge simply slides along the boundary and doesn't change the area; only perpendicular movement contributes to the derivative!
3. **Length ($ds$):** The differential line element along the boundary contour.

Thus the boundary integral becomes:

$$
\int_{\Gamma} (f^- - f^+) \, (\mathbf{n} \cdot \mathbf{v}) \, ds
$$

which can also be approximated with Monte Carlo sampling.

{{< figure src="/images/diff-rendering/svgtex/triangles/9.svg" id="fig-boundary-volume" caption="The Infinitesimal Boundary Volume. For each point on the boundary, we compute its 2D movement $v$ with respect to the differentiating parameter. This movement is projected onto the normal direction $n$ to yield the normal movement speed $n \cdot v$. This projection accounts for the infinitesimal width of the swept area, allowing us to properly measure the infinitesimal area changes at the boundary. Multiplying this projected width by the differential edge segment $ds$ (length) and the color jump (height) calculates the exact boundary derivative contribution." width="100%" >}}


> <details>
> <summary style="cursor: pointer; font-weight: 600;">Complete 2D Triangle Code Implementation (Python)</summary>
>
> ### Code for the above example
> The following code is adapted from SIGGRAPH 2020 Course.
>
> ```python
> import numpy as np
>
> class TriangleMesh:
>     def __init__(self, vertices, indices, colors):
>         self.vertices = np.array(vertices, dtype=np.float64)  # (N, 2) vertices
>         self.indices = np.array(indices, dtype=np.int32)      # (M, 3) face indices
>         self.colors = np.array(colors, dtype=np.float64)      # (M, 3) per-face RGB
>
> def raytrace(mesh, pos):
>     """
>     Uses the half-plane test: a point is inside a triangle if it's
>     on the same side of all three edges.
>     """
>     for i in range(len(mesh.indices)):
>
>         # Extract the current triangle
>         idx = mesh.indices[i]
>         v0, v1, v2 = mesh.vertices[idx[0]], mesh.vertices[idx[1]], mesh.vertices[idx[2]]
>
>         # Edge normals (2D perpendicular: normal of (dx,dy) = (-dy, dx))
>         def normal_2d(v):
>             return np.array([-v[1], v[0]])
>
>         # Get edge normals for all edges of triangles
>         n01 = normal_2d(v1 - v0)
>         n12 = normal_2d(v2 - v1)
>         n20 = normal_2d(v0 - v2)
>
>         # Find in which side pos is for each edge
>         side01 = np.dot(pos - v0, n01) > 0
>         side12 = np.dot(pos - v1, n12) > 0
>         side20 = np.dot(pos - v2, n20) > 0
>
>         # if it is on same side for all edges, then it is inside (since this is 2D)
>         if (side01 and side12 and side20) or (not side01 and not side12 and not side20):
>             return mesh.colors[i], i
>
>     return np.array([0.0, 0.0, 0.0]), -1  # background
>
> def render(mesh, h, w, spp=4):
>     """
>     Forward pass: render the mesh into an image.
>     """
>     img = np.zeros((h, w, 3))    # setup the (H, W, 3) buffer for RGB image
>     sqrt_spp = int(np.sqrt(spp)) # grid cells for stratified sampling
>
>     # For each pixel
>     for y in range(h):
>         for x in range(w):
>             # for each grid cell
>             for dy in range(sqrt_spp):
>                 for dx in range(sqrt_spp):
>
>                     # Offset the position within the pixel
>                     xoff = (dx + np.random.rand()) / sqrt_spp
>                     yoff = (dy + np.random.rand()) / sqrt_spp
>
>                     # compute the color at that position
>                     pos = np.array([x + xoff, y + yoff])
>                     color, _ = raytrace(mesh, pos)
>                     img[y, x] += color / spp
>     return img
>
> def compute_interior_derivatives(mesh, adjoint, spp=4):
>     """
>     Interior derivatives: ∂Loss/∂color.
>     Standard AD works here because color changes are continuous.
>     """
>     img_h, img_w = adjoint.shape[:2]
>     sqrt_spp = int(np.sqrt(spp))
>     d_colors = np.zeros_like(mesh.colors)
>
>     # For each pixel
>     for y in range(img_h):
>         for x in range(img_w):
>             # For each grid cell
>             for dy in range(sqrt_spp):
>                 for dx in range(sqrt_spp):
>
>                     # Find the position within the cell within pixel
>                     xoff = (dx + np.random.rand()) / sqrt_spp
>                     yoff = (dy + np.random.rand()) / sqrt_spp
>
>                     # compute the gradient at that position
>                     pos = np.array([x + xoff, y + yoff])
>                     _, hit_idx = raytrace(mesh, pos)
>                     if hit_idx >= 0:
>                         d_colors[hit_idx] += adjoint[y, x] / spp
>     return d_colors
>
>
> def collect_edges(mesh):
>     """Collect unique edges."""
>     edges = set() # Stores edges as tuples (u, v)
>
>     for idx in mesh.indices:
>         edges.add((min(idx[0], idx[1]), max(idx[0], idx[1])))
>         edges.add((min(idx[1], idx[2]), max(idx[1], idx[2])))
>         edges.add((min(idx[2], idx[0]), max(idx[2], idx[0])))
>
>     # [(u, v) ...]
>     return list(edges)
>
> def build_edge_sampler(mesh, edges):
>     """Build CDF for importance-sampling edges by length."""
>     lengths = []
>
>     # Store the lengths of the edges
>     for v0_id, v1_id in edges:
>         lengths.append(np.linalg.norm(mesh.vertices[v1_id] - mesh.vertices[v0_id]))
>
>     lengths = np.array(lengths)
>
>     # Use the edge lengths as weight for PDF and construct CDF
>     pmf = lengths / lengths.sum()
>     cdf = np.concatenate([[0], np.cumsum(pmf)])
>
>     return pmf, cdf, lengths
>
> def compute_edge_derivatives(mesh, adjoint, n_edge_samples=10000):
>     """∂Loss/∂vertices via Reynolds Transport Theorem."""
>
>     # Extract unique edges and build CDF for sampling
>     img_h, img_w = adjoint.shape[:2]
>     edges = collect_edges(mesh)
>     pmf, cdf, lengths = build_edge_sampler(mesh, edges)
>
>     d_vertices = np.zeros_like(mesh.vertices)
>     screen_dx = np.zeros((img_h, img_w, 3))
>     screen_dy = np.zeros((img_h, img_w, 3))
>
>     for i in range(n_edge_samples):
>         # 1. Pick an edge (importance sampling by length)
>         u = np.random.rand()
>         edge_id = np.searchsorted(cdf, u, side='right') - 1
>         edge_id = np.clip(edge_id, 0, len(edges) - 1)
>         u, v = edges[edge_id]
>
>         # 2. Pick a point on the edge
>         v0 = mesh.vertices[u]
>         v1 = mesh.vertices[v]
>         t = np.random.rand()   # t in [0, 1]
>         p = v0 + t * (v1 - v0)
>
>         xi, yi = int(p[0]), int(p[1])
>         if xi < 0 or yi < 0 or xi >= img_w or yi >= img_h:
>             continue
>
>         # 3. Sample both sides of the edge (the "jump" / discontinuity)
>         edge_dir = (v1 - v0) / np.linalg.norm(v1 - v0)
>         n = np.array([-edge_dir[1], edge_dir[0]])  # a unit normal of the edge (orientation arbitrary; Δf below is measured across this same n)
>         eps = 1e-3
>
>         color_minus, _ = raytrace(mesh, p - eps * n)
>         color_plus, _ = raytrace(mesh, p + eps * n)
>
>         # 4. Compute gradient contribution (Reynolds Transport Theorem)
>         pdf = pmf[edge_id] / lengths[edge_id]
>         weight = 1.0 / (pdf * n_edge_samples)
>         color_diff = color_minus - color_plus  # the jump Δf = f⁻ - f⁺
>         adj = np.dot(color_diff, adjoint[yi, xi])
>
>         # dp/dv0 = (1-t), dp/dv1 = t  (from p = v0 + t*(v1-v0))
>         d_v0 = np.array([(1 - t) * n[0], (1 - t) * n[1]]) * adj * weight
>         d_v1 = np.array([t * n[0], t * n[1]]) * adj * weight
>
>         d_vertices[u] += d_v0
>         d_vertices[v] += d_v1
>
>         # Screen-space derivatives
>         screen_dx[yi, xi] += -n[0] * color_diff * weight
>         screen_dy[yi, xi] += -n[1] * color_diff * weight
>
>     return d_vertices, screen_dx, screen_dy
>
>
> # 1. Scene setup
> c_blue =[15/255, 133/255, 165/255]
> c_red  =[187/255, 37/255, 66/255]
>
> scale = 2.0
> mesh = TriangleMesh(
>     vertices = np.array([
>         # Tri 0 (Red)
>         [10.0, 12.0],[26.0, 1.0], [31.0, 16.0],
>         # Tri 1 (Blue)
>         [2.0, 11.0],[16.0, 2.0], [20.0, 19.0],
>     ]) * scale,
>     indices = [[0, 1, 2], [3, 4, 5]],
>     colors =[c_red, c_blue]
> )
>
> # Window setup
> W, H, spp = 70, 45, 4
> np.random.seed(48)
>
> # 2. Forward Pass
> print("Rendering...")
> img = render(mesh, H, W, spp)
>
> # 3. Backward Pass (Interior: ∂I/∂color)
> adjoint = np.ones((H, W, 3)) # Uniform adjoint to pull gradients
> d_colors = compute_interior_derivatives(mesh, adjoint, spp)
>
> # 4. Backward Pass (Edges: ∂I/∂vertex via boundary sampling)
> d_verts, screen_dx, screen_dy = compute_edge_derivatives(mesh, adjoint, n_edge_samples=W*H)
>
> print("\nVertex Gradients (d_verts):")
> print(np.round(d_verts, 4))
>
> # Output:
> # Vertex Gradients (d_verts):
> # [[ -4.2248   2.533 ]
> #  [  7.4785 -18.8305]
> #  [ 13.7454  13.4763]
> #  [-21.0542   4.3572]
> #  [  0.4232 -20.9386]
> #  [  2.0691  19.6481]]
> #
> # (Monte Carlo estimate with W*H edge samples; the exact values are approximately
> #  [[-4.41, 2.37], [7.28, -19.92], [13.36, 13.73], [-20.87, 4.91], [1.58, -20.15], [3.07, 19.06]].)
> ```
>
> </details>

{{< figure src="/images/diff-rendering/triangles/triangle_gradients.png" id="fig-triangle-gradients" caption="Forward render and its screen-space derivatives $\partial I/\partial x$ and $\partial I/\partial y$ (mean over RGB; red is positive, blue is negative)." width="100%" >}}

While explicitly finding and sampling edges works well for 2D triangles, doing this for complex 3D meshes with secondary bounces such as shadows and reflections is much harder. We now turn to estimators designed for full Monte Carlo light transport.

## Differentiable Monte Carlo Rendering

Our goal is to solve inverse rendering problems of the form:

$$ \hat{\boldsymbol{\pi}} = \arg \min_{\boldsymbol{\pi}} g(I(\boldsymbol{\pi})) $$

where $g$ is an image-based objective function. To simplify the notation, we will consider only the intensity $I$ of a single pixel $j$ and one differentiable parameter $\pi$. The derivations generalize to differentiable rendering of RGB images and multiple parameters. *(Note: from the estimator derivations onward we upgrade $\pi$ to the vector $\boldsymbol{\pi}$, to represent gradients with respect to the entire scene parameter space simultaneously.)*

### Objective Function Gradient
As in the two-triangle example above, the outermost step is just the chain rule. What's new this time is that $I$ itself will be estimated by noisy Monte Carlo samples rather than computed exactly, and we need to handle that carefully. Using the simplified notation, our goal is to compute the derivative $\partial_\pi g(I(\pi))$. The chain rule allows writing this term as:

$$ \partial_\pi g(I(\pi)) = g'(I(\pi)) \partial_\pi I(\pi), $$

where $g'$ is the derivative of the objective function. We further declutter the notation by dropping the explicit dependency of $I$ on $\boldsymbol{\pi}$ from now on. We use Monte Carlo integration to estimate $I$. If we replace $I$ with a Monte Carlo estimator $\hat{I}$ in the equation above and take the expected value we get:

$$ \mathbb{E} \big[ \partial_{\boldsymbol{\pi}} g(\hat{I}) \big] = \mathbb{E} \big[ g'(\hat{I}) \partial_{\boldsymbol{\pi}} \hat{I} \big] = \mathbb{E} \big[ g'(\hat{I}) \big] \mathbb{E} \big[ \partial_{\boldsymbol{\pi}} \hat{I} \big] + \text{Cov} \big[ g'(\hat{I}), \partial_{\boldsymbol{\pi}} \hat{I} \big] \neq \partial_{\boldsymbol{\pi}} g(I). $$

Generally, this is not an unbiased estimator of the true objective gradient. One source of bias is that $g'(\hat{I})$ and $\partial_{\boldsymbol{\pi}} \hat{I}$ use the same random samples, producing the covariance term. We can remove that covariance term, provided the random streams are independent, by using a primal estimator $\hat{I}^p$ for $g'$ and a separate derivative estimator $\partial_{\boldsymbol{\pi}} \hat{I}^a$:

$$ \mathbb{E} \big[ g'(\hat{I}^p) \partial_{\boldsymbol{\pi}} \hat{I}^a \big] = \mathbb{E} \big[ g'(\hat{I}^p) \big] \partial_{\boldsymbol{\pi}} I. $$

In practice, this means rendering two images with independent random number streams. If $g'$ is nonlinear (i.e., for losses other than L2), a second plug-in bias can remain because $\mathbb{E}[g'(\hat I^p)]$ need not equal $g'(I)$; increasing the primal sample count reduces this bias. For the L2 loss, $g'$ is linear and this bias vanishes.

### Detached Estimator

The remaining challenge is to estimate $\partial_{\boldsymbol{\pi}} I$ itself. The following derivation assumes that the integrand has no $\boldsymbol{\pi}$-dependent discontinuities. Mathematically, we need to differentiate a parameter-dependent, high-dimensional integral over light paths:

$$ \partial_{\boldsymbol{\pi}} I = \partial_{\boldsymbol{\pi}} \int_{\mathcal{P}} f(\mathbf{x}, \boldsymbol{\pi}) \, \mathrm{d}\mathbf{x}, $$

Here, a path $\mathbf{x}=(\mathbf{x}_0,\ldots,\mathbf{x}_k)$ is a sequence of sensor, surface, and emitter vertices, and $\mathcal{P}$ denotes the union of these path spaces over possible lengths $k$. A renderer also makes discrete choices, including path length, light or BSDF lobe selection, and Russian roulette; we return to those choices below. The function $f$ is the parameter-dependent contribution of a path. If $f$ does not contain parameter-dependent discontinuities, we can directly estimate its derivative using Monte Carlo integration. The derivative operator can be moved into the integral:

$$ \partial_{\boldsymbol{\pi}} \int_{\mathcal{P}} f(\mathbf{x}, \boldsymbol{\pi}) \, \mathrm{d}\mathbf{x} = \int_{\mathcal{P}} \partial_{\boldsymbol{\pi}} f(\mathbf{x}, \boldsymbol{\pi}) \, \mathrm{d}\mathbf{x} \approx \frac{1}{N} \sum_{i=1}^N \frac{\partial_{\boldsymbol{\pi}} f(\mathbf{x}_i, \boldsymbol{\pi})}{p(\mathbf{x}_i, \boldsymbol{\pi})}. $$

For this estimator, we need to differentiate the evaluation of $f$. We do not have to differentiate the sampling process that produces $\mathbf{x}_i$ or the corresponding PDF $p(\mathbf{x}_i)$. We call this estimator **detached** since both sampling and PDF evaluation are detached from the differentiation process. This is the most commonly used estimator in differentiable rendering. Zeltner et al. (2021) [[12]](#ref-12) provide the systematic study of this attached/detached distinction that the next two subsections summarize (see {{< figref "fig-taxonomy-estimators" >}} for the overall taxonomy).

{{< figure src="/images/diff-rendering/zeltner/taxonomy_of_estimators.svg" id="fig-taxonomy-estimators" caption="A taxonomy of differential estimators, showing key operations that can be applied to a “primal” integral: Monte Carlo importance sampling, multiple importance sampling, and differentiation. Because these operations do not commute, they lead to many different differential estimators. The explicit dependence of $f$ and $p$ on $\boldsymbol{\pi}$ is omitted for brevity. (Image and caption adapted from Zeltner et al. [[12]](#ref-12))" width="100%" >}}

If $f$ contains $\boldsymbol{\pi}$-dependent discontinuities, additional precautions are required (e.g., edge sampling or reparameterization). In this case, the detached estimator captures only the **interior term** of the Reynolds Transport Theorem; the **boundary integral** from moving discontinuities must be estimated separately and added to obtain the full derivative. Similarly, if the path space $\mathcal{P}$ is parameter-dependent, we need to account for changes in its geometry or switch to a parameterization of the integration domain that is independent of $\boldsymbol{\pi}$.


### Attached Estimator

While conceptually simple, the detached estimator does not handle all potential use cases. In particular, it does not support perfectly specular BSDFs. Such BSDFs are delta functions, which do not yield valid derivatives. The solution to this problem is to also differentiate the BSDF sampling process. By doing so, we switch from differentiating the integrand by itself to differentiating the ratio of integrand to PDF. This avoids having to differentiate the delta function of the specular BSDF, as it cancels out with the sampling density.

Differentiating the sampling process can be interesting beyond perfectly specular surfaces. Many of the sampling steps in a Monte Carlo renderer are highly scene-dependent. For example, the roughness parameter of a microfacet BSDF will affect the sampling of the scattered direction. This and other sampling methods usually transform a set of uniformly distributed random numbers to the desired target distribution, e.g., using inverse transform sampling. We can interpret this transformation as a reparameterization of the original integral.

Because the sampling strategy may produce different distributions depending on the parameter $\boldsymbol{\pi}$, this choice also affects the variance properties of the resulting gradient estimator.

Formally, sampling strategies can be understood as a change of variables to new coordinates $\mathbf{u} \in \mathcal{U}$ parameterizing the integration domain $\mathcal{P}$ via a mapping $\mathcal{T} : \mathcal{U} \to \mathcal{P}$, where $\mathcal{U} =[0, 1]^n$ is a unit-sized hypercube of suitable dimension. The space $\mathcal{U}$ is called the *primary sample space*. The mapping $\mathbf{x} = \mathcal{T}(\mathbf{u})$ is constructed from a target density $p(\mathbf{x})$ so that its Jacobian determinant satisfies $|J_\mathcal{T}(\mathbf{u})| = p(\mathbf{x})^{-1}$. The reparameterized integral then takes the form:

$$ I = \int_{\mathcal{P}} f(\mathbf{x}, \boldsymbol{\pi}) \, \mathrm{d}\mathbf{x} = \int_{\mathcal{U}} f(\mathcal{T}(\mathbf{u}, \boldsymbol{\pi}), \boldsymbol{\pi}) |J_\mathcal{T}(\mathbf{u}, \boldsymbol{\pi})| \, \mathrm{d}\mathbf{u} = \int_{\mathcal{U}} \frac{f(\mathcal{T}(\mathbf{u}, \boldsymbol{\pi}), \boldsymbol{\pi})}{p(\mathcal{T}(\mathbf{u}, \boldsymbol{\pi}), \boldsymbol{\pi})} \, \mathrm{d}\mathbf{u}. $$

This formulation is called **attached**, since samples geometrically follow the motion of $\mathcal{T}(\mathbf{u}, \boldsymbol{\pi})$ with respect to perturbations of $\boldsymbol{\pi}$. Similar to before, we can build an estimator of the derivative by applying Monte Carlo integration:

$$ \partial_{\boldsymbol{\pi}} I = \int_{\mathcal{U}} \partial_{\boldsymbol{\pi}} \left[ \frac{f(\mathcal{T}(\mathbf{u}, \boldsymbol{\pi}), \boldsymbol{\pi})}{p(\mathcal{T}(\mathbf{u}, \boldsymbol{\pi}), \boldsymbol{\pi})} \right] \mathrm{d}\mathbf{u} \approx \frac{1}{N} \sum_{i=1}^N \partial_{\boldsymbol{\pi}} \left[ \frac{f(\mathcal{T}(\mathbf{u}_i, \boldsymbol{\pi}), \boldsymbol{\pi})}{p(\mathcal{T}(\mathbf{u}_i, \boldsymbol{\pi}), \boldsymbol{\pi})} \right]. $$

The attached estimator is primarily useful for perfectly specular surfaces, but it can also produce lower variance than the detached version for derivatives of BSDFs with low roughness. On the other hand, the additional motion of the samples might introduce more variance in the evaluation of other terms in the integrand.

Attached sampling handles a local delta interaction when the sampled specular direction changes smoothly with the scene parameters. It does not by itself resolve discontinuous visibility through a chain of specular events or changes in caustic-path topology. Those cases require specialized path-space or manifold techniques and are outside the surface-visibility methods developed here.

Finally, the attached estimator is more difficult to use as in practice it requires handling discontinuities in the sampling function $\mathcal{T}$. Examples of such discontinuities are discrete sampling decisions (such as BSDF component selection) or discontinuities due to sampled rays hitting different objects as $\boldsymbol{\pi}$ changes.

| Question | Detached estimator | Attached estimator |
| --- | --- | --- |
| What is differentiated? | The path contribution $f$ | The complete sample weight $f/p$ and continuous sampling map $\mathcal{T}$ |
| Do samples move with $\boldsymbol{\pi}$? | No | Yes, through $\mathcal{T}(\mathbf{u},\boldsymbol{\pi})$ |
| Typical use | Smooth finite-valued BSDFs and emission | Delta BSDFs and low-roughness sampling |
| Main difficulty | Misses parameter-dependent boundaries | Also misses boundary terms, and additionally turns static discontinuities (and discrete decisions) into parameter-dependent ones through $\mathcal{T}$ |

### Discrete Sampling Decisions and MIS

The attached formula assumes a differentiable map $\mathcal{T}$, but practical path tracers also make discrete decisions: selecting a light or BSDF lobe, accepting a Russian-roulette continuation, or choosing among multiple importance sampling (MIS) techniques. A branch selected by a Bernoulli or categorical sample is locally constant, so ordinary pathwise AD cannot differentiate the change in its probability.

Russian roulette gives a useful example. If a path survives with probability $q(\pi)$, its surviving contribution is divided by $q(\pi)$. Differentiating the factor $1/q$ while treating the sampled survive/terminate decision as constant omits the derivative of the decision probability and is generally biased. Two consistent options exist (the first is standard practice, e.g. Zeltner et al. [[12]](#ref-12)):

1. **Detach the proposal decision and its compensation.** Sample survival using the current $q$, but stop gradients through both the discrete decision and $q$ in the Monte Carlo weight. The resulting detached estimator differentiates the underlying transport contribution rather than the proposal mechanism.
2. **Differentiate the probability consistently.** Add the corresponding score-function term, or use a valid continuous reparameterization when one exists. This is usually more expensive and can have high variance.

The same rule applies to light and lobe selection. MIS adds another layer because its weights depend on the PDFs of several techniques. Proposal PDFs should not be differentiated selectively: differentiating a PDF denominator while detaching the sample that produced it is the mixed failure mode described in Example 1. MIS weights are more forgiving. Because they sum to one, detached estimators stay unbiased whether their MIS weights are attached or detached. The combination to avoid is *attached* estimators with *detached* MIS weights, which can be severely biased (Zeltner et al. [[12]](#ref-12), Sec. 3.3). The attach/detach choice can even be made separately for each technique (see {{< figref "fig-mis-decision" >}}). In practice, Zeltner et al. recommend jointly attaching or detaching each estimator together with its MIS weight.

{{< figure src="/images/diff-rendering/zeltner/MIS_decision.svg" id="fig-mis-decision" caption="The decision of whether to attach or detach a sampling technique and its MIS weight can be made separately for each technique, as illustrated by this derivation sketch. (Image by Zeltner et al. [[12]](#ref-12))" width="100%" >}}

---

### Explicit Edge Sampling (Li et al.)

While the interior term is straightforward to evaluate with the differentiable Monte Carlo estimators introduced above, the boundary integral poses a greater challenge: derivatives arising from visibility discontinuities must either be integrated explicitly over silhouette edges or reformulated as an equivalent smooth-domain integral.

Li et al. (2018) [[10]](#ref-10) model visibility with Heaviside step functions. Differentiating a step function yields a Dirac delta concentrated on the moving edge, so their estimator naturally decomposes the image derivative into two parts: the smooth interior term, handled by standard Monte Carlo sampling with AD, and the singular boundary term, estimated by a dedicated edge sampler. This decomposition is the distributional counterpart of the Reynolds Transport Theorem split derived above.

#### Primary Visibility

We begin with the $2D$ pixel filter integral, which for each pixel integrates the pixel filter $k$ against the incoming radiance $L$. The radiance itself may be a further integral over light sources or the hemisphere, but for convenience we absorb everything into a single scene function $f(x,y) = k(x,y)L(x,y)$, the $f$ used throughout the remainder of this section. The pixel color $I$ is then:
$$
I = \int \int k(x, y) L(x, y)\; dx\; dy.
$$

{{< figure src="/images/diff-rendering/edge_sampling/primary_pixel.svg" id="fig-primary-pixel" caption="2D pixel filter integration over an image plane showing the interior area sample $f(x,y)$ and the moving silhouette edge boundary term." width="100%" >}}

Under the paper's assumptions of non-interpenetrating triangle meshes, finite-area emitters, non-delta BSDFs, and static scenes, the relevant visibility discontinuities occur at projected triangle edges. This makes it possible to integrate over them explicitly. Li et al. presented the first differentiable path tracer that accounts for visibility discontinuities together with global illumination, estimating the boundary term by Monte Carlo sampling of the edges responsible for visibility jumps. Open boundary edges, view-dependent silhouette edges, and sharp edges where neighbouring faces have differing normals can all define discontinuities; with smooth shading, only edges across which the scene function actually jumps contribute to the boundary estimator.

{{< figure src="/images/diff-rendering/edges.svg" id="fig-geometric-edges" caption="Three types of edges (drawn in yellow) that can cause geometric discontinuities: (a) boundary, (b) silhouette, and (c) sharp. (Image from Zhao, Jakob & Li [[1]](#ref-1))" width="100%" noinvert=true >}}

A $2D$ triangle edge partitions the domain into two half-spaces, $f_u$ and $f_l$ (illustrated below). The discontinuity across the edge can be modelled with the Heaviside step function $\theta$:
$$
f(x, y) = \theta(\alpha(x, y)) f_u(x, y) + \theta(-\alpha(x, y)) f_l(x, y)
$$

<div style="width: 100%; overflow-x: auto;">
<iframe src="/interactive/diff-render/heaviside.html"
        width="100%"
        height="400"
        frameborder="0"
        style="border-radius:0px; min-width: 600px; display: block;">
</iframe>
</div>

where $f_u$ represents the upper half-space, $f_l$ represents the lower half-space, and $\alpha$ defines the edge equation formed by the triangles. For each edge with endpoints $\mathbf{a} = (a_x, a_y)$ and $\mathbf{b} = (b_x, b_y)$, we construct the edge equation $\alpha(x, y) = Ax + By + C$. Since $\alpha(x, y) = 0$ along the line passing through both endpoints, substituting $\mathbf{a}$ and $\mathbf{b}$ yields:

$$
\alpha(x, y) = (a_y - b_y)x + (b_x - a_x)y + (a_x b_y - b_x a_y).
$$

A scene function $f$ can be rewritten as a sum of such Heaviside functions $\theta$, one per edge, and $f_i$ itself can contain further nested Heaviside terms (a single triangle is the product of three Heaviside step functions). This fact is also crucial for generalization to secondary visibility.

$$\int \int f(x,y)\; dx\;dy = \sum_i \iint \theta(\alpha_i(x,y))\,f_i(x,y) dx\;dy.$$


<div class="paper-fig-row">
  <div>
    {{< figure src="/images/diff-rendering/edge_sampling/heaviside_triangle.svg" id="fig-heaviside-triangle" caption="(a) Triangle formed by product of three Heaviside step functions $\prod_{i=1}^3 \theta(\alpha_i)$." width="100%" >}}
  </div>
  <div>
    {{< figure src="/images/diff-rendering/edge_sampling/pixel_partition.svg" id="fig-pixel-partition" caption="(b) Pixel domain partition into regions via Heaviside sum $\sum_i \theta(\alpha_i) f_i$." width="84%" >}}
  </div>
</div>

{{< figure src="/images/diff-rendering/edge_sampling/heaviside_sum.svg" id="fig-heaviside-sum" caption="Decomposition of the pixel integral into a sum of Heaviside-masked region integrals." width="100%" >}}


Analytically differentiating a single term in this sum, we apply the product and chain rules step by step:

$$
\begin{equation}
\begin{aligned}
\nabla \iint \theta(\alpha_i) f_i \, \mathrm{d}x\mathrm{d}y &= \iint \nabla \left[ \theta(\alpha_i) f_i \right] \, \mathrm{d}x\mathrm{d}y && \text{[Swap operator]} \\
&= \iint \left( \nabla \theta(\alpha_i) f_i + \theta(\alpha_i) \nabla f_i \right) \, \mathrm{d}x\mathrm{d}y && \text{[Product rule]} \\
&= \iint \left( {\color{#ff6b6b}\delta(\alpha_i) \nabla\alpha_i} f_i + \theta(\alpha_i) \nabla f_i \right) \, \mathrm{d}x\mathrm{d}y && \text{[Chain rule: } \nabla\theta(u) = \delta(u)\nabla u\text{]} \\
&= \underbrace{{\color{#e69138}\iint \delta(\alpha_i) \nabla\alpha_i f_i \, \mathrm{d}x\mathrm{d}y}}_{\text{boundary term}} + \underbrace{{\color{#0f85a5}\iint \theta(\alpha_i) \nabla f_i \, \mathrm{d}x\mathrm{d}y}}_{\text{interior term}} && \text{[Split boundary and interior]}
\end{aligned}
\label{eq:2d-edge-derivation}
\end{equation}
$$


The second (interior) term simply replaces $f_i$ with its gradient, which automatic differentiation handles directly. All of the new machinery developed below targets the first (boundary) term.

Because $\delta(\alpha_i(x,y))$ is nonzero only on the curve $\{\alpha_i(x,y) = 0\}$, the edge itself, the 2D area integral collapses to a 1D integral along that curve. This converts the Dirac delta into an ordinary arc-length integral over the edge:
$$
\begin{equation}
\iint \delta(\alpha_i(x, y))\,\nabla\alpha_i\, f_i(x, y) \;dx\,dy
= \int_{\alpha_i(x, y) = 0} \frac{\nabla\alpha_i(x, y)}{\lVert \nabla_{x,y}\alpha_i(x, y) \rVert}\, f_i(x, y) \; d\sigma(x,y)
\label{eq:2d-delta-to-arclength}
\end{equation}
$$

{{< figure src="/images/diff-rendering/edge_sampling/area_to_line_integral.svg" id="fig-area-to-line-integral" caption="Dimensionality collapse converting the 2D Dirac delta area integral into a 1D arc-length line integral along the boundary edge $\alpha_i(x,y) = 0$." width="100%" >}}

<blockquote style="margin: 1.5rem 0; padding: 0.8rem 1.2rem; border-left: 4px solid var(--site-link-color, #1565c0); background: var(--site-blockquote-bg, #f4f6fb); border-radius: 8px;">
<details>
<summary style="cursor: pointer;"><strong>2D Area Integral to 1D Arc-Length Line Integral</strong></summary>

<div style="margin-top: 1rem;">

Assume that $\alpha \in C^1$ and that $\nabla\alpha \neq 0$ on the regular level set
$$ \mathcal{C}=\{(x,y)\mid \alpha(x,y)=0\}. $$

Near any point on $\mathcal{C}$, introduce local coordinates $(n,\sigma)$, where $n$ is the signed distance measured along the unit normal
$$ \mathbf n=\frac{\nabla\alpha}{\|\nabla\alpha\|}, $$
and $\sigma$ is the arc-length parameter along the curve.

Along the normal direction,
$$ \frac{\partial\alpha}{\partial n} =\nabla\alpha\cdot\mathbf n =\|\nabla\alpha\|, $$
so that
$$ d\alpha=\|\nabla\alpha\|\,dn, \qquad dn=\frac{d\alpha}{\|\nabla\alpha\|}. $$

Since the signed-distance coordinate has unit Jacobian on the curve, the area element becomes
$$ dx\,dy =dn\,d\sigma =\frac{d\alpha}{\|\nabla\alpha(x,y)\|}\,d\sigma. $$

Substituting this change of variables into the area integral gives
$$ \iint_{\mathbb R^2} \delta(\alpha)\,\mathbf g\;dx\,dy = \int_{\mathcal C} \left( \int_{-\infty}^{\infty} \delta(\alpha) \frac{\mathbf g(x,y)}{\|\nabla\alpha(x,y)\|} \,d\alpha \right) d\sigma. $$

Applying the one-dimensional sifting property of the Dirac delta, $\int_{-\infty}^{\infty}\delta(\alpha)h(\alpha)\,d\alpha =h(0)$, yields
$$ \iint_{\mathbb R^2} \delta(\alpha(x,y)) \,\mathbf g(x,y)\,dx\,dy = \int_{\alpha=0} \frac{\mathbf g(x,y)}{\|\nabla\alpha(x,y)\|} \,d\sigma. $$

Finally, setting $\mathbf g(x,y)=\nabla\alpha_i(x,y)\,f_i(x,y)$ immediately gives Equation $\eqref{eq:2d-delta-to-arclength}$. 

</div>
</details>
</blockquote>


The gradients of the edge equations $\alpha_i$ are:
$$
\begin{aligned}
\lVert \nabla_{x,y}\alpha_i \rVert &= \sqrt{(a_x - b_x)^2 + (a_y - b_y)^2} \\
\frac{\partial\alpha_i}{\partial a_x} &= b_y - y, \quad \frac{\partial\alpha_i}{\partial a_y} = x - b_x \\
\frac{\partial\alpha_i}{\partial b_x} &= y - a_y, \quad \frac{\partial\alpha_i}{\partial b_y} = a_x - x \\
\frac{\partial\alpha_i}{\partial x} &= a_y - b_y, \quad \frac{\partial\alpha_i}{\partial y} = b_x - a_x.
\end{aligned}
$$

<blockquote style="margin: 1.5rem 0; padding: 0.8rem 1.2rem; border-left: 4px solid var(--site-link-color, #1565c0); background: var(--site-blockquote-bg, #f4f6fb); border-radius: 8px; overflow: hidden; width: 100%; box-sizing: border-box;">
<details>
<summary style="cursor: pointer;"><strong>Derivation of Edge Equation Partial Derivatives</strong></summary>

<div style="margin-top: 1rem; overflow-x: auto; overflow-y: hidden; max-width: 100%;">

The implicit edge equation $\alpha(x,y)$ for the line connecting endpoints $\mathbf{a} = (a_x, a_y)$ and $\mathbf{b} = (b_x, b_y)$ is given by the cross product determinant:
$$ \alpha(x,y) = (a_y - b_y)x + (b_x - a_x)y + (a_x b_y - b_x a_y). $$

Differentiating $\alpha(x,y)$ with respect to each variable step by step:

1. **Spatial Derivatives ($x, y$)**
   $$ \frac{\partial\alpha}{\partial x} = a_y - b_y, \qquad \frac{\partial\alpha}{\partial y} = b_x - a_x $$
   The norm of the spatial gradient equals the length of the edge segment:
   $$ 
   \begin{aligned}
   \lVert \nabla_{x,y}\alpha \rVert &= \sqrt{\left(\frac{\partial\alpha}{\partial x}\right)^2 + \left(\frac{\partial\alpha}{\partial y}\right)^2} \\
   &= \sqrt{(a_y - b_y)^2 + (b_x - a_x)^2} \\
   &= \sqrt{(a_x - b_x)^2 + (a_y - b_y)^2}.
   \end{aligned} 
   $$

2. **Vertex $\mathbf{a}$ Derivatives ($a_x, a_y$)**
   $$ 
   \begin{aligned} 
   \frac{\partial\alpha}{\partial a_x} &= \frac{\partial}{\partial a_x}\big[(a_y - b_y)x + (b_x - a_x)y + (a_x b_y - b_x a_y)\big] \\
   &= -y + b_y = b_y - y \\[0.6em]
   \frac{\partial\alpha}{\partial a_y} &= \frac{\partial}{\partial a_y}\big[(a_y - b_y)x + (b_x - a_x)y + (a_x b_y - b_x a_y)\big] \\
   &= x - b_x. 
   \end{aligned} 
   $$

3. **Vertex $\mathbf{b}$ Derivatives ($b_x, b_y$)**
   $$ 
   \begin{aligned} 
   \frac{\partial\alpha}{\partial b_x} &= \frac{\partial}{\partial b_x}\big[(a_y - b_y)x + (b_x - a_x)y + (a_x b_y - b_x a_y)\big] \\
   &= y - a_y \\[0.6em]
   \frac{\partial\alpha}{\partial b_y} &= \frac{\partial}{\partial b_y}\big[(a_y - b_y)x + (b_x - a_x)y + (a_x b_y - b_x a_y)\big] \\
   &= -x + a_x = a_x - x. \quad
   \end{aligned} 
   $$

</div>
</details>
</blockquote>

Gradients with respect to other scene parameters, such as camera pose, 3D vertex positions, or vertex normals, follow by applying the chain rule through the projection of the triangle vertices:

$$
\frac{\partial \alpha}{\partial \pi} = \sum_{k\in\{x, y\}} \frac{\partial \alpha}{\partial a_k} \frac{\partial a_k}{\partial \pi} + \frac{\partial \alpha}{\partial b_k} \frac{\partial b_k}{\partial \pi}
$$

The image function across an edge $\alpha_i = 0$ is a step combination of the upper/interior color $f_u$ and lower/exterior color $f_l$:
$$
\begin{aligned}
f(x,y) &= \theta(\alpha_i) f_u(x,y) + \theta(-\alpha_i) f_l(x,y) \\[0.4em]
&= f_l(x,y) + \theta(\alpha_i)\big(f_u(x,y) - f_l(x,y)\big).
\end{aligned}
$$
Differentiating yields $\nabla \theta(\alpha_i) = \delta(\alpha_i) \nabla \alpha_i$, which isolates the color jump $\Delta f = f_u - f_l$ across the boundary.

To evaluate the 1D boundary integral over an edge $E$ with endpoints $\mathbf{a}$ and $\mathbf{b}$, we reparameterize the arc length via a line parameter $t \in [0,1]$ using $(x(t), y(t)) = (1-t)\mathbf{a} + t\mathbf{b}$. Since $\mathrm{d}\sigma = \lVert\mathbf{b}-\mathbf{a}\rVert\,\mathrm{d}t = \lVert E \rVert\,\mathrm{d}t$, the integral transforms as:

$$
\begin{aligned}
I_E &= \int_E \frac{\nabla\alpha_i(x,y)}{\lVert\nabla_{x,y}\alpha_i(x,y)\rVert} \big(f_u(x,y) - f_l(x,y)\big) \,\mathrm{d}\sigma(x,y) \\[0.8em]
&= \int_0^1 \frac{\nabla\alpha_i(x(t),y(t))}{\lVert\nabla_{x,y}\alpha_i(x(t),y(t))\rVert} \big(f_u(x(t),y(t)) - f_l(x(t),y(t))\big) \, \lVert E \rVert \, \mathrm{d}t.
\end{aligned}
$$

To estimate this integral via Monte Carlo, we first select a candidate edge $E$ from the scene with a discrete probability $P(E)$. We then draw a sample point $\mathbf{x}_j = (x_j, y_j)$ uniformly along the length of $E$. 

The marginal probability density $p(\mathbf{x}_j)$ of selecting a specific boundary point $\mathbf{x}_j$ is evaluated using the law of total probability over the set of all edges $\mathcal{E}$:
$$
\begin{aligned}
p(\mathbf{x}_j) &= \sum_{E' \in \mathcal{E}} p(\mathbf{x}_j \mid E') \, P(E') & \quad &[\text{Law of total probability}] \\[0.6em]
&= p(\mathbf{x}_j \mid E) \, P(E) & \quad &[\text{Point } \mathbf{x}_j \text{ is exclusive to edge } E] \\[0.6em]
&= \frac{1}{\lVert E \rVert} \, P(E) & \quad &[\text{Uniform sampling along edge length } \lVert E \rVert]
\end{aligned}
$$
*(Note: we safely ignore the measure-zero set of vertices where edges intersect).*

Substituting this probability density $p(\mathbf{x}_j)$ into the standard primary Monte Carlo estimator $\frac{1}{N}\sum_{j=1}^N \frac{f(\mathbf{x}_j)}{p(\mathbf{x}_j)}$ yields the unbiased boundary estimator:

$$
\frac{1}{N}\sum_{j=1}^N \frac{\lVert E_j \rVert}{P(E_j)} \frac{\nabla\alpha_{E_j}(x_j,y_j)\,\big(f_u(x_j,y_j)-f_l(x_j,y_j)\big)}{\lVert \nabla_{x,y}\alpha_{E_j}(x_j,y_j)\rVert}
$$

where $\lVert E \rVert$ is the projected screen-space length of edge $E$, and $P(E)$ is the discrete probability of selecting that edge.

In practice, if we employ smooth shading, most triangle edges lie entirely in continuous regions where, by definition of continuity, $f_u(x,y) = f_l(x,y)$. The Dirac integral is therefore zero for these internal edges, and only **silhouette edges** have non-zero contributions to the gradients. 

Given a camera viewpoint $\mathbf{v}$ and an edge associated with two adjacent faces with normals $\mathbf{n}_f$ and $\mathbf{n}_b$, the edge is a silhouette if for any point $\mathbf{p}$ on it, the view vector $\mathbf{p} - \mathbf{v}$ faces opposite directions with respect to the two normals:

$$
\operatorname{sign}(\langle \mathbf{p} - \mathbf{v}, \mathbf{n}_f \rangle) \neq \operatorname{sign}(\langle \mathbf{p} - \mathbf{v}, \mathbf{n}_b \rangle).
$$

{{< figure src="/images/diff-rendering/edge_sampling/silhouette.svg" id="fig-edge-silhouette" caption="Silhouette edges are the main cause of visibility discontinuities. Given a viewpoint $\mathbf{v}$ and an edge associated with two faces, the edge is a silhouette if for any point $\mathbf{p}$ on it, the view vector $\mathbf{p} - \mathbf{v}$ faces towards different directions with respect to the two normals: $\operatorname{sign}(\langle \mathbf{p} - \mathbf{v}, \mathbf{n}_f \rangle) \neq \operatorname{sign}(\langle \mathbf{p} - \mathbf{v}, \mathbf{n}_b \rangle)$. (Image from Zhao, Jakob & Li [[1]](#ref-1))" width="100%" >}}

<iframe src="/interactive/diff-render/silhouette.html"
        width="100%"
        height="500"
        frameborder="0"
        style="border: none; min-width: 100%; margin: 1rem 0 2rem 0;">
</iframe>

To select the edges, all triangle meshes are projected into screen space and clipped against the camera frustum. We then select a silhouette edge $E$ with probability proportional to its screen-space length:
$$
P(E) = \frac{\lVert E \rVert}{\sum_{E' \in \mathcal{E}_{\text{sil}}} \lVert E' \rVert},
$$
and uniformly pick a sample point $\mathbf{x}_j$ along the selected edge. Notice that choosing $P(E) \propto \lVert E \rVert$ neatly cancels the length term $\lVert E \rVert$ in the Monte Carlo weight $\frac{\lVert E \rVert}{P(E)}$, leaving simply the sum of all projected silhouette lengths.

This method handles occlusion naturally. If a sample is blocked by another surface, $(x, y)$ lands on the continuous part of the contribution function $f(x, y)$, producing $f_u(x, y) = f_l(x, y)$. Such samples evaluate to zero in the difference and contribute nothing to the gradient ({{< figref "fig-edge-sampling" >}}b).

{{< figure src="/images/diff-rendering/edge_sampling/half_spaces.svg" id="fig-edge-sampling" caption="(a) Edge sampling: An edge splits the space into half-spaces $f_u$ and $f_l$. Li et al. estimate the boundary gradient by sampling a point on the edge (blue) and evaluating the difference between the two sides. (b) Occlusion handling: Occluded samples (grey) land on continuous regions, producing identical values on both sides that cancel out in the boundary derivative. (Image by Li et al. [[10]](#ref-10))" width="100%" >}}

#### Secondary Visibility

{{< figure src="/images/diff-rendering/reparam/secondary_visibility.svg" id="fig-edge-secondary-visibility" caption="(a) Secondary visibility: a geometry edge $(v_0, v_1)$ and shading point $p$ split the 3D space into two half-spaces $h_u$ and $h_l$ and introduce discontinuity. Assuming the blocker is moving right, Li et al. integrate over the edge to compute the difference. By doing so, they take account of the increase in blocker area and the decrease in light source area looking from the shading point. The integration over edge is defined on the intersection between the scene manifold and the plane formed by the shading point and the edge (the semi-transparent triangle). (b) Width correction: the orientation of the infinitesimal width of the edge differs from the scene surface element the edge intersects with. During integration they project the scene surface element width onto the edge surface element. The ratio of the widths between the two is determined by $\frac{1}{\sin\theta}$, which is one over the length of the cross product between the normal of the edge plane and the scene surface ($\frac{1}{\lVert n_m \times n_h \rVert}$). (Image by Li et al. [[10]](#ref-10))" width="100%" >}}

This method can be generalized to handle shadows, reflections, and indirect illumination by integrating over the $3D$ scene.

Similar to the primary visibility case, an edge $(v_0, v_1)$ in 3D introduces a step function into the scene function $h$:
$$
\theta(\alpha(p, m))h_u(p, m) + \theta(-\alpha(p, m))h_l(p, m).
$$
The 3D edge function $\alpha(m)$ is obtained by constructing a plane through the shading point $p$ and the two edge vertices. The sign of the dot product of $m - p$ with the plane normal assigns each point to one of the two half-spaces. Concretely, the edge equation is defined as
$$
\alpha(p, m) = (m - p) \cdot (v_0 - p) \times (v_1 - p).
$$
The gradient computation follows the same derivation as primary visibility, now applying the 3D counterparts of $\eqref{eq:2d-edge-derivation}$ and $\eqref{eq:2d-delta-to-arclength}$ with $x, y$ replaced by $p, m$. The resulting edge integral, the scene-surface analogue of the screen-space boundary integral, is:
$$
\int_{\alpha(p, m)=0} \frac{\nabla\alpha(p, m)}{\lVert \nabla_m\alpha(p, m) \rVert} h(p, m)\frac{1}{\lVert n_m \times n_h \rVert}\mathrm{d}\sigma'(m)
$$
$$
n_h = \frac{(v_0 - p) \times (v_1 - p)}{\lVert (v_0 - p) \times (v_1 - p) \rVert},
$$
where $n_m$ is the surface normal at $m$. Two key differences distinguish this 3D integral from its screen-space counterpart. First, the measure $\sigma'(m)$ is no longer the arc length along the 2D edge; instead it measures the projected length from the edge through the shading point $p$ onto the scene manifold (the semi-transparent triangle in {{< figref "fig-edge-secondary-visibility" >}}(a) illustrates this projection). Second, an additional area-correction factor $\lVert n_m \times n_h \rVert$ appears because the scene surface element must be projected onto the infinitesimal width of the edge ({{< figref "fig-edge-secondary-visibility" >}}(b)).

<iframe src="/interactive/diff-render/secondary_visibility_correction.html" width="100%" height="540px" frameborder="0" style="border:none; width:100%; overflow:hidden; border-radius: 8px; margin: 1.5rem 0; box-shadow: 0 4px 20px rgba(0,0,0,0.1);"></iframe>
To evaluate this integral with Monte Carlo sampling, we reparameterize from the surface point $m$ to the edge line parameter $t \in [0,1]$, where $m(t)$ is the projection of $v_0 + t(v_1 - v_0)$ onto the scene manifold:
$$
\begin{equation}
\int_0^1 \frac{\nabla\alpha(p, m(t))}{\lVert \nabla_m\alpha(p, m(t)) \rVert}h(p, m(t))\frac{\lVert J_m(t) \rVert}{\lVert n_m \times n_h \rVert}\mathrm{d}t. \label{eq:3d-edge-integral}
\end{equation}
$$

Here the Jacobian $J_m(t)$ is a 3D vector that captures how the edge $(v_0, v_1)$ projects onto the scene manifold as a function of the line parameter.

<blockquote style="margin: 1.5rem 0; padding: 0.8rem 1.2rem; border-left: 4px solid var(--site-link-color, #1565c0); background: var(--site-blockquote-bg, #f4f6fb); border-radius: 8px;">
<details>
<summary style="cursor: pointer; font-weight: 600;">Derivation of the 3D edge Jacobian $J_m(t)$</summary>
<div style="margin-top: 1rem;">

We derive the Jacobian $J_m(t)$ in Equation $\eqref{eq:3d-edge-integral}$. The goal is to compute the derivatives of point $m(t)$ with respect to the line parameter $t$. The relation between $m(t)$ and $t$ is described by a ray-plane intersection. That is, we are intersecting a plane at point $m$ with normal $n_m$ with a ray of origin $p$ and unnormalized direction $\omega(t)$:

$$\omega(t) = v_0 + (v_1 - v_0)t - p$$

$$\tau(t) = \frac{(m - p) \cdot n_m}{\omega(t) \cdot n_m}$$

$$m(t) = p + \tau(t)\omega(t).$$

We can then derive the derivative $J_m(t) = \frac{\partial m(t)}{\partial t}$ as:

$$J_m(t) = \tau(t)\left((v_1 - v_0) - \omega(t)\frac{(v_1 - v_0) \cdot n_m}{\omega(t) \cdot n_m}\right)$$
</div>
</details>
</blockquote>

The partial derivatives of $\alpha(p, m)$ required by the edge integral are:
$$
\begin{aligned}
\lVert \nabla_m\alpha(p, m) \rVert &= \lVert (v_0 - p) \times (v_1 - p) \rVert \\
\nabla_{v_0}\alpha(p, m) &= (v_1-p)\times(m-p), \\
\nabla_{v_1}\alpha(p, m) &= (m-p)\times(v_0-p), \\
\nabla_p\alpha(p, m) &= (v_1-p)\times(v_0-p)
+(m-p)\times(v_1-p)
+(v_0-p)\times(m-p).
\end{aligned}
$$

These are the corrected forms from the paper's published erratum. In particular, $p$ occurs in all three factors of the scalar triple product, so its derivative is not equal to $\nabla_m\alpha$.

Unlike primary visibility where the camera viewpoint is fixed, the shading point $\mathbf{p}$ varies across bounces throughout the scene. Consequently, an acceleration structure is required to prune non-contributing silhouette edges efficiently.

#### Selecting an Edge

Explicit edge sampling is attractive for primary visibility because the camera is fixed and projected silhouettes can be precomputed. Secondary visibility is harder: the shading point changes at every path vertex, and performance degrades with geometric and depth complexity. Containing that cost is what the acceleration structures below are for.

Three factors govern the importance of an edge at a given shading point: the geometric foreshortening (proportional to inverse squared distance to the edge), the material response between the shading point and the point on the edge, and the incoming radiance from the edge direction (e.g. whether it hits a light source or not).

To importance-sample edges efficiently, Li et al. build two acceleration hierarchies:

**3D BVH** for triangle edges associated with only one face (boundary edges) and meshes without smooth shading normals, built from the 3D positions of each edge's two endpoints.

**6D BVH** for the remaining edges, built from the two endpoint positions and the two normals of the adjacent faces.

Each hierarchy node stores a cone direction and opening angle covering all possible normal directions within it, enabling quick rejection of non-silhouette edges. The directional components are scaled by $\frac{1}{8}$ the diagonal of the scene's bounding box, and during construction the node is split along the dimension with the longest extent.

The hierarchy is traversed twice. The first traversal focuses on edges that overlap with the cone subtended by the light source at the shading point, using a box-cone intersection to quickly discard edges that do not intersect the light sources. The second traversal samples all edges. The two sets of samples are combined using multiple importance sampling.

During traversal, for each node an importance value is computed by upper-bounding the contribution: total edge length $\times$ inverse squared distance $\times$ a Blinn-Phong BRDF bound. Nodes that do not contain any silhouette receive zero importance. Both children are traversed if the shading point lies inside both bounding boxes, the BRDF bound exceeds a threshold (set to $1$), or the angle subtended by the light cone is smaller than $\cos^{-1}(0.95)$.

#### Importance Sampling a Single Edge

Once an edge is selected, a point along it must be chosen. With a highly specular BRDF, only a small portion of the edge carries significant contribution. The Linearly Transformed Cosine (LTC) distribution provides a closed-form solution for the integral between a point and a linear light source, weighted by BRDF and geometric foreshortening. The integrated CDF is numerically inverted via Newton's method for importance sampling, using a precomputed table of fitted LTC lobes for the target BRDFs.

Compared to the baseline of uniformly sampling edges by length, this importance sampling strategy is far more effective at capturing rare events (shadows cast by a small light source or very specular reflections of edges) and produces images with much lower variance. The problem is structurally similar to next-event estimation with many light sources, where the set of important sources depends on the current shading point.

#### Limitations
***Performance.*** The authors' CPU implementation takes seconds to minutes for a small (256×256, ~4 spp) image, with the bottleneck in either edge sampling or automatic differentiation. Later work (Loubet et al. [[11]](#ref-11)) also showed that edge sampling for secondary visibility degrades as the number of edges and depth complexity grow.

***Other light transport phenomena.*** The method assumes static scenes with no participating media; combining it with volumetric derivative methods is left as future work in the paper. Differentiating motion blur requires sampling on 4D edges with an extra time dimension.

***Interpenetrating geometries and parallel edges.*** Dealing with the derivatives of interpenetration of triangles requires a mesh splitting process and its derivatives. Interpenetration can happen if the mesh is generated by some simulation process. This method also does not handle the case where two edges are perfectly aligned as seen from the center of projection (camera or shadow ray origin). However, these are zero-measure sets in path space, and as long as the two edges are not perfectly aligned to the viewport, we will be able to converge to the correct solution.

***Shader discontinuities.*** The method assumes the BSDF models and shaders are differentiable and does not handle discontinuities in the shaders. They also don't handle the discontinuities at total internal reflection and some other BRDFs relying on discrete operations.

Edge sampling sets the template that the rest of this section varies: find the boundary, sample it, add its contribution. One direction is to keep that template and make the search better. Zhang et al. (2020) [[9]](#ref-9) lift it into path space, sampling points and directions on silhouette edges and expanding them outwards into complete paths connecting sensor and emitter, which is harder to implement but produces high-quality edge gradients under difficult lighting. The other direction, taken next, is to stop searching for the boundary altogether.

---

### Reparameterizing Visibility Discontinuities (Loubet et al.)

Explicit edge sampling does not always scale efficiently and is difficult to generalize to implicit surface representations, where discontinuities are not simply a discrete set of mesh edges.

Loubet et al. [[11]](#ref-11) instead apply a change of variables that removes or reduces the parameter-dependence of discontinuity locations. If the transformation fixes every moving discontinuity exactly, the derivative operator can be moved inside the transformed integral and accounting for its Jacobian yields an unbiased gradient estimator. Their practical rotations approximate this ideal transformation, however, so the paper describes the resulting gradients as low-bias rather than unbiased.

Given a transformation $\mathcal{T}:\mathcal{Y}\rightarrow\mathcal{X}$, the reparameterized integral

$$
\int_\mathcal{X} f(x, \pi)\; \mathrm{d}x = \int_\mathcal{Y} f(\mathcal{T}(y, \pi), \pi) |\operatorname{det} J_\mathcal{T}| \, \mathrm{d}y
$$

can be differentiated under the integral sign in the usual way.


#### 1D Example

Consider differentiating the integral derivative:

$$ \partial_\pi \int_{\mathbb{R}} \mathbb{1}_{[\pi, \infty]}(x) g(x) \, \mathrm{d}x. $$

The integrand has a step function at position $\pi$ multiplied by a smooth function $g$. The step discontinuity prevents moving $\partial_\pi$ inside the integral. Substituting $y = x - \pi$ (with unit Jacobian $|\operatorname{det} J_\mathcal{T}| = 1$) yields:

$$
I = \int_\mathcal{X} f(x)\, \mathrm{d}x = \int_\mathcal{Y} \mathbb{1}_{[0, \infty]}(y) g(y + \pi) \, \mathrm{d}y
$$

The indicator $\mathbb{1}_{[0, \infty]}(y)$ no longer depends on $\pi$, making the integrand differentiable with respect to $\pi$ for almost every fixed sample $y$:

$$
\frac{\partial I}{\partial \pi} \approx \frac{1}{N} \sum_{i=1}^N \frac{\partial}{\partial \pi} \frac{\mathbb{1}_{[0, \infty]}(y_i) g(y_i + \pi)}{p(y_i)}
$$

Two equivalent interpretations:
- Instead of integrating a function with a moving discontinuity, we integrate in a reparameterized domain where the discontinuity location is fixed.
- This is equivalent to importance sampling $\int f(x) \, \mathrm{d}x$ using samples $x_i(\pi) = y_i + \pi$ that *follow* the movement of the discontinuity.

To preserve the primal computation of $I$, the transformation $\mathcal{T}$ should be the identity map at the current parameter value $\pi_0$, i.e., $\mathcal{T}(y, \pi) = y + \pi - \pi_0$. The step location is fixed at $y = \pi_0$, allowing automatic differentiation to evaluate the smooth motion of $g$ without differentiating through a moving visibility test. Note that the sampling density $p(y_i)$ must not depend on $\pi$, otherwise parameter dependencies are reintroduced into the integrand.

<iframe src="/interactive/diff-render/reparam_1d.html" width="100%" height="360px" frameborder="0" style="border:none; width:100%; overflow:hidden;"></iframe>

{{< figure src="/images/diff-rendering/integral_domain.svg" id="fig-reparameterized-domain" caption="Changing the integration domain can turn a moving discontinuity into a smooth differentiable estimator. (Image by Delio Vicini [[2]](#ref-2))" width="100%" >}}

#### Removing Discontinuities Using Rotations

{{< figure src="/images/diff-rendering/reparam/discontinuity.svg" id="fig-integrand-discontinuity" caption="For integrands with small angular support, visibility discontinuities typically consist of a single object silhouette. (Image by Loubet et al. [[11]](#ref-11))" width="100%" >}}

A typical shading integral can contain complex parameter-dependent discontinuities. However, when the integrand has small angular support (e.g., narrow pixel reconstruction filters, glossy BSDF lobes, or small light sources), the discontinuity within the support reduces to the silhouette of a single object, as shown in {{< figref "fig-integrand-discontinuity" >}}.

The displacement of a silhouette on $\mathbb{S}^2$ under infinitesimal perturbations of $\pi$ is well approximated by a spherical rotation (the spherical counterpart of a planar domain translation). As the support shrinks, this approximation improves, becoming exact in the limit. Assuming a suitable rotation $R(\boldsymbol{\omega}, \pi)$ exists, the change of variables

$$
I = \int_{\mathbb{S}^2} f(\boldsymbol{\omega}, \pi) \, \mathrm{d}\boldsymbol{\omega} = \int_{\mathbb{S}^2} f(R(\boldsymbol{\omega}, \pi), \pi) \, \mathrm{d}\boldsymbol{\omega}
$$

makes $f(R(\boldsymbol{\omega}, \pi), \pi)$ continuous with respect to $\pi$ for each direction $\boldsymbol{\omega}$. The rotation determinant is $|\operatorname{det} J_R| = 1$, and $R$ depends explicitly on $\pi$.

{{< figure src="/images/diff-rendering/reparam/conv_zoomed.png" id="fig-conv-zoomed" caption="Zooming into the support of a convolution shows how small-support kernels isolate single geometric edges, making local rotations a good approximation. (Image by Loubet et al. [[11]](#ref-11))" width="100%" >}}

Rotations are simple to compute and accurately track local boundary movements. Using $R$ to reparameterize the integral yields the Monte Carlo estimator:

$$
E = \frac{1}{N} \sum_{i=1}^N \frac{f(R(\boldsymbol{\omega}_i, \pi), \pi)}{p(\boldsymbol{\omega}_i, \pi_0)} \approx I
$$

where $\boldsymbol{\omega}_i \sim p(\cdot, \pi_0)$ are drawn from the default sampling distribution (e.g., BSDF sampling) evaluated at $\pi_0$ rather than $\pi$, removing sample dependency on $\pi$.

#### Generalizing to Functions with Large Support

{{< figure src="/images/diff-rendering/reparam/spherical_rotations.svg" id="fig-spherical-rotations" caption="Spherical rotations (left) approximate silhouette motion, while spherical convolution (right) reduces large-support integrands to narrow kernels. (Image by Loubet et al. [[11]](#ref-11))" width="100%" >}}

When integrands have large support on $\mathbb{S}^2$, they contain multiple interacting silhouettes that violate the single-object assumption, causing bias in local rotation estimates.

To resolve this, we leverage the property that the integral of a function $f$ equals the integral of its spherical convolution:

$$
\begin{equation}
\int_{\mathbb{S}^2} f(\boldsymbol{\omega}) \, \mathrm{d}\boldsymbol{\omega} = \int_{\mathbb{S}^2} \int_{\mathbb{S}^2} f(\boldsymbol{\mu}) k(\boldsymbol{\mu}, \boldsymbol{\omega}) \, \mathrm{d}\boldsymbol{\mu} \, \mathrm{d}\boldsymbol{\omega} \label{eq:reparam_conv}
\end{equation}
$$

where $k$ is a normalized spherical convolution kernel, which Loubet et al. require to satisfy (their Eq. 17):

$$
\int_{\mathbb{S}^2} k(\boldsymbol{\mu}, \boldsymbol{\omega}) \, \mathrm{d}\boldsymbol{\mu} = 1, \quad \forall \boldsymbol{\omega} \in \mathbb{S}^2
$$

This normalization makes $k(\cdot, \boldsymbol{\omega})$ a valid density for sampling the offset direction $\boldsymbol{\mu}$, which the estimator below needs. Strictly speaking, swapping the order of integration shows that the identity itself needs normalization over the *other* argument, $\int_{\mathbb{S}^2} k(\boldsymbol{\mu}, \boldsymbol{\omega})\,\mathrm{d}\boldsymbol{\omega} = 1$ for all $\boldsymbol{\mu}$. The two conditions coincide for rotationally symmetric kernels that depend only on $\boldsymbol{\mu}\cdot\boldsymbol{\omega}$, such as the von Mises–Fisher kernel used in practice, so both hold at once.

By choosing $k$ to be a smooth, concentrated distribution (such as a von Mises-Fisher distribution) with small angular support, the inner integral is restricted to a small domain, restoring compatibility with local rotations.

<blockquote style="margin: 1.5rem 0; padding: 0.8rem 1.2rem; border-left: 4px solid var(--site-link-color, #1565c0); background: var(--site-blockquote-bg, #f4f6fb); border-radius: 8px;">
<details id="vmf-distribution">
<summary style="cursor: pointer; font-weight: 600;">von Mises-Fisher (vMF) Distribution & Sampling</summary>

<div style="margin-top: 1rem;">

The von-Mises-Fisher (vMF) distribution is commonly used to describe directional data and can be regarded as akin to the isotropic Gaussian distribution on the sphere in $D$ dimensions, $\mathbb{S}^{D-1}$. It is parametrized by a mean direction $\mu \in \mathbb{S}^{D-1}$ and a concentration $\tau > 0$ (written $\kappa$ in most rendering papers, including Bangaru et al. below). Its density is defined as:

$$
\text{vMF}(n; \mu, \tau) = Z(\tau) \exp(\tau \mu^T n) , \quad Z(\tau) = (2\pi)^{-D/2} \frac{\tau^{D/2-1}}{\mathrm{I}_{D/2-1}(\tau)} ,
$$

where $\mathrm{I}_\nu$ is the modified Bessel function of the first kind of order $\nu$. In $D = 3$ dimensions, the normalizer simplifies to:

$$
Z(\tau) = \frac{\tau}{4\pi \sinh(\tau)} = \frac{\tau}{2\pi(\exp \tau - \exp(-\tau))} .
$$

A numerically more stable way of writing the vMF distribution in 3D is:

$$
\text{vMF}(n; \mu, \tau) = \frac{\tau \exp \left( \tau (\mu^T n - 1) \right)}{2\pi (1 - \exp(-2\tau))} .
$$

<iframe src="/interactive/vmf_sphere.html" title="von Mises-Fisher (vMF) distribution demo" style="width:100%; max-width:760px; height:440px; border:1px solid var(--border); background: var(--theme); display:block; margin: 1.5rem auto;"></iframe>
<p style="text-align: center; font-size: 0.9rem; margin-top: -1rem; margin-bottom: 2rem; color: var(--text-sub);">
  Depiction of the von-Mises-Fisher (vMF) distributions on the unit sphere in 3D, $\mathbb{S}^2$, and 2D. The color encodes the probability density function value of the vMF over the whole sphere. As $\tau \to \infty$ the von-Mises-Fisher distribution approaches a delta function on the sphere at its mode $\mu$. From the coloring it can be observed that the von-Mises-Fisher distribution is isotropic. <em>(Drag on the widget to move the mode direction $\mu$ and adjust the concentration $\tau$ using the slider).</em>
</p>

**Sampling in 3D**
To sample a random vector from a vMF distribution with mode $m = (0, 0, 1)$, first sample variables $v$ and $u$:

$$
v \sim \text{Unif}(\mathbb{S}^{1}), \qquad u \sim p(u; \tau) = \frac{\tau}{2 \sinh \tau} \exp(\tau u)
$$

In practice, $v$ is obtained by normalizing a sample from a zero-mean isotropic 2D Gaussian (equivalently $v=(\cos 2\pi\xi_2,\ \sin 2\pi\xi_2)$), and $u$ is sampled via inverse transform sampling using a uniform random variable $\xi \sim \text{Unif}(0, 1)$:

$$
u = F^{-1}(\xi) = 1 + \tau^{-1} \log \left( \xi + (1 - \xi) \exp(-2\tau) \right)
$$

The vMF-distributed direction $n$ in local coordinates is then:

$$
n = \begin{pmatrix} \sqrt{1 - u^2} v & u \end{pmatrix}
$$

Finally, rotate $n$ from mode $m$ to mean direction $\mu$ using Rodrigues' rotation formula ${}^\mu R_m = \text{Exp}\big([\theta\,\hat{w}]_\times\big)$ with unit axis $\hat{w} = \frac{m \times \mu}{\lVert m \times \mu \rVert}$ and angle $\theta = \arccos(\mu^T m)$ (or, avoiding the singularity at $\mu = m$, the matrix $R = \alpha I + [\beta]_\times + \beta\beta^T/(1+\alpha)$ with $\alpha = m\cdot\mu$, $\beta = m\times\mu$, introduced below; valid except at $\mu = -m$).

</div>
</details>
</blockquote>

Based on these observations, Loubet et al. introduced an additional convolution to handle integrals with large support as illustrated in {{< figref "fig-spherical-rotations" >}}(right).

To evaluate Equation $\eqref{eq:reparam_conv}$ numerically, we sample outer directions $\omega_i$ and offset directions $\mu_i \sim k(\cdot, \omega_i)$, giving the combined estimator:

$$
\begin{equation}
I \approx E = \frac{1}{N} \sum_{i=1}^N
\frac{f(R_i(\mu_i,\pi),\pi)\,
k(R_i(\mu_i,\pi),\omega_i(\pi),\pi)}
{p(\omega_i(\pi),\pi)\,p_k(\mu_i)}
\label{eq:conv_estimator}
\end{equation}
$$

The size of the spherical kernel $k$ provides a trade-off between variance and bias: narrower kernels model local edge displacements accurately but decrease the chance of finding discontinuities (increasing variance), while wider kernels reduce variance but increase rotation-approximation bias. For a fixed kernel, the practical estimator is not consistent: tracing more paths reduces variance but does not remove bias from an imperfect rotation or a missed discontinuity.

#### Determining Suitable Rotations Using Ray Tracing

Determining rotation matrices that track boundary motion without explicitly searching for silhouette edges is key to making this reparameterization practical for high scene complexity.

A central insight of Loubet et al. is that finding a suitable change of variables does not require identifying silhouette edges or even knowing whether an integrand contains a discontinuity. The only required information is how surface points move under infinitesimal perturbations of scene parameters $\pi$.

Because the integrand has small support, the displacement of points on silhouette edges closely approximates the displacement of nearby surface positions on the same object. We exploit this by tracing a small batch of auxiliary rays (four in the paper's implementation) within the integrand's support; too few rays raise the probability of missing a discontinuity, which biases the gradient. Using distance and surface normal information, a heuristic selects a candidate occluder point whose motion under parameter changes tracks that of the silhouette.

{{< figure src="/images/diff-rendering/reparam/occlusion_estimate.svg" id="fig-reparam-occlusion" caption="From a pair of surface points $p_0$ and $p_1$ that are visible from a point $p$, Loubet et al. estimate the occlusion between the corresponding objects using first-order surface approximations from the normals at $p_0$ and $p_1$. Figures (a) and (b) show cases where one plane occludes the other intersection point from $p$. Figures (c) and (d) illustrate the case of an intersection between objects that can be estimated from the intersection of the planes. (Image by Loubet et al. [[11]](#ref-11))" width="100%" >}}

Projecting the selected point onto $S^2$ gives direction $\omega_P(\pi)$, with $\omega_{P_0} = \omega_P(\pi_0)$. A differentiable rotation matrix $R(\pi)$ is then constructed to satisfy:

$$
R(\pi_0) \omega = \omega, \quad \forall \omega \in S^2 \qquad \text{and} \qquad \frac{\partial}{\partial \pi} R(\pi) \omega_{P_0} = \frac{\partial}{\partial \pi} \omega_P(\pi)
$$

Thus $R(\pi_0) = I$ (leaving primal ray tracing unchanged) while its derivative tracks the occluder's motion to first order. Appendix B of Loubet et al. provides a closed-form formula for $R(\pi)$.


<blockquote style="margin: 1.5rem 0; padding: 0.8rem 1.2rem; border-left: 4px solid var(--site-link-color, #1565c0); background: var(--site-blockquote-bg, #f4f6fb); border-radius: 8px;">
<details>
<summary style="cursor: pointer; font-weight: 600;">Differentiable Rotation Matrices</summary>
<div style="margin-top: 1rem;">

Evaluating local reparameterizations requires differentiable rotation matrices $R$ that map direction $\mathbf{\omega}_a$ to $\mathbf{\omega}_b$ such that $R\mathbf{\omega}_a = \mathbf{\omega}_b$. In particular, these matrices must be evaluated in the limit $\mathbf{\omega}_a \to \mathbf{\omega}_b$—where $R$ equals the identity matrix, but its gradients with respect to $\mathbf{\omega}_a$ and $\mathbf{\omega}_b$ remain non-trivial. Standard Rodrigues' rotation [Belongie 2019] [[16]](#ref-16) suffers from a singularity at $\mathbf{\omega}_a = \mathbf{\omega}_b$ because it divides by the norm of the rotation axis. Loubet et al. factor out and simplify this norm, yielding the smooth expression:

$$R = \alpha I + [\mathbf{\beta}]_\times + \frac{1}{1 + \alpha} \mathbf{\beta} \mathbf{\beta}^T$$

where $\alpha = \mathbf{\omega}_a \cdot \mathbf{\omega}_b$, $\mathbf{\beta} = \mathbf{\omega}_a \times \mathbf{\omega}_b$ and

$$[\mathbf{u}]_\times = \begin{bmatrix} 0 & -u_z & u_y \\ u_z & 0 & -u_x \\ -u_y & u_x & 0 \end{bmatrix}$$

This formulation is well-defined and differentiable even when $\mathbf{\omega}_a = \mathbf{\omega}_b$.
</div>
</details>
</blockquote>

{{< figure src="/images/diff-rendering/reparam/overview.svg" id="fig-reparam-overview" caption="Overview of the reparameterization algorithm. For each integral, a small number of rays are intersected against the scene geometry (steps 1, 3, 5) and the resulting information is used to construct suitable local rotations (red arcs). These rotations do not affect the primal computation (steps 2, 4, 6) but introduce gradients that correct for the presence of discontinuities. (Image by Loubet et al. [[11]](#ref-11))" width="100%" >}}

Crucially, this construction requires only standard ray intersection queries (well suited for hardware acceleration) and the auxiliary rays can often be reused for Monte Carlo integration.


#### Variance Reduction Using Control Variates

A naive implementation of the change-of-variables estimator introduced above exhibits significant gradient variance. Loubet et al. resolve this by leveraging **control variates** constructed from correlated path pairs.

##### The Origin of Gradient Variance

Consider a general reparameterized Monte Carlo estimator evaluating an integral over domain $\mathcal{Y}$:

$$
E = \frac{1}{N} \sum_{i=1}^N f(\mathcal{T}(y_i, \pi), \pi) \underbrace{\frac{k(\mathcal{T}(y_i, \pi), \pi)}{k(\mathcal{T}(y_i, \pi_0), \pi_0)}}_{=: w_i(\pi)}
$$

At $\pi = \pi_0$, the transformation is the identity $\mathcal{T}(y, \pi_0) = y$, giving $w_i(\pi_0) = 1$. The primal estimate $E = \frac{1}{N}\sum f(y_i, \pi_0)$ is unaffected.

Differentiating $E$ with respect to $\pi$ via the product rule yields:

$$
\frac{\partial E}{\partial \pi} = \frac{1}{N} \sum_{i=1}^N \left( \frac{\partial f(\mathcal{T}(y_i, \pi), \pi)}{\partial \pi} w_i(\pi) + f(\mathcal{T}(y_i, \pi), \pi) \frac{\partial w_i(\pi)}{\partial \pi} \right)
$$

Now consider a constant integrand $f(x) = c$. The true derivative of the integral $\int c \, \mathrm{d}x$ is zero. Consequently:

$$
\mathbb{E}\left[ c \sum_{i=1}^N \frac{\partial w_i(\pi)}{\partial \pi} \right] = 0 \implies \mathbb{E}\left[ \frac{\partial w_i(\pi)}{\partial \pi} \right] = 0
$$

While the expected derivative of the weights $w_i(\pi)$ is zero for any distribution $k$, individual sample weight gradients $\frac{\partial w_i(\pi)}{\partial \pi}$ are non-zero and fluctuate randomly. These fluctuations introduce severe variance into gradient estimates.

##### Control Variates Formulation

The classical control variates method reduces the variance of an estimator $E$ using a correlated estimator $F$ with known expectation $\mathbb{E}[F]$:

$$
E' = E + \alpha (F - \mathbb{E}[F])
$$

where optimal variance reduction is achieved when $\alpha = -\frac{\operatorname{Cov}(E, F)}{\operatorname{Var}(F)}$.

Since $\mathbb{E}\left[ \frac{\partial w_i(\pi)}{\partial \pi} \right] = 0$, we construct the control variate $F(\pi) = \frac{1}{N}\sum_{i=1}^N w_i(\pi)$, whose *gradient* has zero expectation and whose value at $\pi_0$ is known exactly, $F(\pi_0) = 1$. This modifies the estimator to:

$$
E' = \frac{1}{N} \sum_{i=1}^N \left[ f(\mathcal{T}(y_i, \pi), \pi) w_i(\pi) + \alpha \big(w_i(\pi) - w_i(\pi_0)\big) \right]
$$

Differentiating $E'$ at $\pi = \pi_0$ gives:

$$
\frac{\partial E'}{\partial \pi} = \frac{1}{N} \sum_{i=1}^N \frac{\partial}{\partial \pi} \Big[ f(\mathcal{T}(y_i, \pi), \pi) w_i(\pi) + \alpha w_i(\pi) \Big]
$$

If $f(x) = c$ is constant, setting $\alpha = -c$ makes $\frac{\partial E'}{\partial \pi} = 0$ for every sample point, completely eliminating gradient variance. For a general smooth function, $\alpha$ should therefore approximate the negative average value of $f$. It may reduce variance substantially without introducing bias, provided it is independent of the weight gradient to which it is applied.

##### Cross-Reduction with Correlated Path Pairs

To determine $\alpha$ without introducing bias (as $\alpha$ must remain independent of sample weights $w_i$), Loubet et al. employ a **cross-weighting scheme** using pairs of correlated paths ($r_0$ and $r_1$).

Path $i \in \{0, 1\}$ accumulates radiance across scattering bounces $l$:

$$
r_i = \sum_{l=0}^\infty f_{i,l}(\pi) W_{i,l}(\pi)
$$

where $W_{i,l}(\pi)$ is the product of reparameterization weights along path $i$ up to bounce $l$, and $f_{i,l}(\pi)$ represents throughput and emitter radiance.

By using $\alpha=-f_{1,l}$ for path 0 and $\alpha=-f_{0,l}$ for path 1, the cross-reduced path contribution $r'$ is:

$$
\begin{equation}
\begin{split}
r' &= \frac{1}{2} \sum_{l=0}^\infty \Big( f_{0,l}(\pi) W_{0,l}(\pi) - f_{1,l}(\pi) \big(W_{0,l}(\pi) - W_{0,l}(\pi_0)\big) \\\\
&\qquad\qquad + f_{1,l}(\pi) W_{1,l}(\pi) - f_{0,l}(\pi) \big(W_{1,l}(\pi) - W_{1,l}(\pi_0)\big) \Big)
\end{split}
\end{equation}
$$

Correlated path pairs reuse the random numbers for path-construction steps except those that affect the local reparameterization weights. Those samples remain independent so that $f_{0,l}$ is uncorrelated with $\partial_\pi W_{1,l}$ and vice versa. Under this independence condition, cross-reduction lowers gradient variance for direct and multi-bounce illumination without adding bias, at the cost of tracing paired paths.

{{< figure src="/images/diff-rendering/reparam/correlated_paths.svg" id="fig-reparam-correlated-paths" caption="Loubet et al.'s method samples correlated paths that share some of their random numbers, while others are chosen independently. The gradients associated with the resulting pairs of nearby paths (blue and red) contain uncorrelated terms that they leverage in conjunction with the technique of control variates to reduce variance substantially without adding bias. (Image by Loubet et al. [[11]](#ref-11))" width="100%" >}}

#### Limitations

***Variance and Bias of gradient estimates.*** The gradients have significant variance in several cases including high-order diffuse interreflections. Other cases exhibiting variance include rapidly changing radiance values, e.g., in very sharp shadows in locations where an occluder directly touches another surface that is being shadowed. 

For a fixed convolution kernel size, the estimators are not consistent: they do not converge to the correct gradients when more rays are traced. While it is generally assumed that stochastic gradient descent requires unbiased gradients, accurate and low-variance gradients are preferable to unbiased but uninformative gradients for approaching a local minimum within few steps. However, bias could potentially deteriorate the convergence when approaching a solution during the last steps of an optimization.

***Other light transport phenomena.*** The method relies on several simplifying assumptions that may not hold in particular scenarios. For example, the assumption that there is a single type of discontinuity within the support of an integrand may not hold when two discontinuities are very close to each other.

The method does not support perfectly specular materials and degenerate light sources containing Dirac delta functions.

---

### Unbiased Warped-Area Sampling (Bangaru et al., 2020)

Bangaru et al. [[8]](#ref-8) ask whether the boundary term can be estimated using the same *area samples* as an ordinary path tracer. Their answer is yes: apply the divergence theorem to replace flux through visibility boundaries by divergence throughout the smooth interior. The resulting method does not enumerate or sample silhouette edges. This is different from merely smoothing visibility; the construction specifies conditions under which the area estimator represents the exact boundary derivative.

{{< figure src="/images/diff-rendering/bangaru/taxonomy.svg" id="fig-bangaru-taxonomy" caption="Taxonomy of differentiable rendering. Both boundary sampling techniques rely on complex importance sampling data structures. Li et al. [2018] use a 6D Hough tree to find silhouettes and Zhang et al. [2020] pre-compute a spatio-angular photon map in order to find important segments. In contrast, the reparameterization method (Loubet et al. [2019]) is lightweight, and only needs to compute a rotation on-the-fly during the standard Monte Carlo rendering process, but it is biased. Warped-area sampling retains the simplicity and flexibility of the reparameterization method while solving its bias problem. (Image and caption adapted from Bangaru et al. [[8]](#ref-8))" width="100%" >}}

#### Boundary Integral in Differentiable Rendering

Let $D$ be an angular integration domain and partition it, only for the derivation, into disjoint regions $D_i(\boldsymbol{\pi})$ such that $f(\boldsymbol{\omega};\boldsymbol{\pi})$ is continuous within the boundaries of each piece, and all the discontinuities are at the boundaries of the domain. Therefore the domains $D_i$ are dependent on the scene parameters $\boldsymbol{\pi}$:

$$
\frac{\partial I}{\partial \boldsymbol{\pi}} = \sum_i \frac{\partial}{\partial \boldsymbol{\pi}} \int_{D_i(\boldsymbol{\pi})} f(\boldsymbol{\omega}; \boldsymbol{\pi}) \,\mathrm{d}\boldsymbol{\omega}
$$

By applying Reynolds transport theorem $\eqref{eq:reynolds-transport-theorem}$, we get:

$$
\partial_{\boldsymbol{\pi}} I = \underbrace{{\color{#0f85a5}\sum_i \int_{D_i'} \partial_{\boldsymbol{\pi}} f(\boldsymbol{\omega};\boldsymbol{\pi})\,\mathrm{d}\boldsymbol{\omega}}}_{\text{Interior derivative integral}} + \underbrace{{\color{#e69138}\sum_i \oint_{\partial D_i} f(\boldsymbol{\omega};\boldsymbol{\pi}) \left\langle \partial_{\boldsymbol{\pi}}\boldsymbol{\omega}, \mathbf{n}_\perp \right\rangle \,\mathrm{d}\ell}}_{\text{Boundary derivative integral}}
$$

where $D_i'=D_i\setminus\partial D_i$. The first term is the usual interior derivative. The second measures the flux produced by moving discontinuities. Note that the jump $\Delta f$ of Equation $\eqref{eq:reynolds-transport-theorem}$ does not appear explicitly here: once the domain is partitioned, each piece contributes its own one-sided value of $f$ against its own outward normal, and the jump reappears when adjacent pieces are summed.

This partition is only a device used in the proof; evaluating the estimator does not require clipping the scene into the regions $D_i$ or enumerating their boundaries.

{{< figure src="/images/diff-rendering/warparea/pixel_content.svg" id="fig-warparea-pixel-content" caption="Differentiating boundary movements. Bangaru et al.'s goal is to compute the derivative of the average color inside domain $D$ with respect to scene parameter $\boldsymbol{\pi}$. (a) shows an example of the geometric contents of a pixel, (b) illustrates how they partition domain $D$ into disjoint regions such that all the discontinuities are at the boundaries $\partial D_i(\boldsymbol{\pi})$. They can then properly take the change of the boundaries into consideration when computing derivatives of discontinuous functions inside the integrals. (Image by Bangaru et al. [[8]](#ref-8))" width="100%" >}}

#### Area Form of the Boundary Derivative

The boundary term is still an integral over curves we would have to find. Bangaru et al.'s move is to introduce a vector field $\mathcal{V}_{\boldsymbol{\pi}}(\boldsymbol{\omega})$ that interpolates the boundary velocity into the interior, then apply the divergence theorem to $f\mathcal{V}_{\boldsymbol{\pi}}$ to convert that curve integral back into an integral over the interior.

**Divergence theorem (Gauss-Ostrogradsky).** Several vector calculus results (Green’s theorem, the divergence theorem, Stokes’ theorem) relate the boundary integral to the interior integral:

$$
\oint_{\partial A} \mathbf{f} \cdot \mathbf{n} \mathrm{d}\mathbf{s} = \iint_{A - \partial A} \nabla_{\omega} \cdot \mathbf{f} \mathrm{d}\omega.
$$

Bangaru et al. apply the divergence theorem to rewrite the *boundary derivative integral* in the same domain as the *interior derivative integral*:

$$
\begin{aligned}
I_B &= \oint_{\partial D} f(\boldsymbol{\omega};\boldsymbol{\pi}) \left\langle\partial_{\boldsymbol{\pi}}\boldsymbol{\omega},\mathbf{n}_\perp\right\rangle\,\mathrm{d}\ell && [\text{Boundary flux from Reynolds transport theorem}] \\
&= \oint_{\partial D} \left( f(\boldsymbol{\omega};\boldsymbol{\pi})\mathcal{V}_{\boldsymbol{\pi}}(\boldsymbol{\omega}) \right) \cdot \mathbf{n}_\perp\,\mathrm{d}\ell && [\text{Replace boundary velocity with warp field } \mathcal{V}_{\boldsymbol{\pi}}] \\
&= \iint_{D'} \nabla_{\boldsymbol{\omega}}\!\cdot \left(f(\boldsymbol{\omega};\boldsymbol{\pi})\mathcal{V}_{\boldsymbol{\pi}}(\boldsymbol{\omega})\right) \,\mathrm{d}\boldsymbol{\omega} && [\text{Apply Divergence Theorem over interior domain } D'] \\
&= \iint_{D'} \left[ \left(\nabla_{\boldsymbol{\omega}}f\right)\cdot\mathcal{V}_{\boldsymbol{\pi}} + f\,\nabla_{\boldsymbol{\omega}}\!\cdot\mathcal{V}_{\boldsymbol{\pi}} \right]\mathrm{d}\boldsymbol{\omega} && [\text{Expand divergence via vector product rule}]
\end{aligned}
$$

where the warp field $\mathcal{V}_{\boldsymbol{\pi}}(\boldsymbol{\omega})$ is a *smooth interpolation* of the boundary velocity $\partial_{\boldsymbol{\pi}}\boldsymbol{\omega}$. The last step expands the divergence product rule to separate the advection and domain-change terms for the Monte Carlo estimation set up later.

Consequently, an area sample contributes three conceptually different derivatives:

$$
\partial_{\boldsymbol{\pi}} f + \left(\nabla_{\boldsymbol{\omega}}f\right)\cdot\mathcal{V}_{\boldsymbol{\pi}} + f\,\nabla_{\boldsymbol{\omega}}\!\cdot\mathcal{V}_{\boldsymbol{\pi}}.
$$

The first is the ordinary interior derivative. The second moves the sample with the warp. The third accounts for local expansion or contraction of the warped domain. Dropping the divergence term is only valid for volume-preserving warps.

#### Validity Conditions for the Warp

There are infinitely many warp fields that satisfy the divergence equivalence. To ensure the applicability of the divergence theorem, a warp field $\mathcal{V}_{\boldsymbol{\pi}}(\boldsymbol{\omega})$ is defined as **valid** for a boundary velocity $\partial_{\boldsymbol{\pi}}\boldsymbol{\omega}^{(b)}$ if and only if it satisfies two strict criteria:

1. **Interior Continuity ($C^0$ Continuity):** The field must be continuous everywhere inside the open interior domain $D' = D \setminus \partial D$:
   $$\mathcal{V}_{\boldsymbol{\pi}}(\boldsymbol{\omega}) \in C^0(D'), \quad \forall \boldsymbol{\omega} \in D'$$

2. **Boundary Consistency ($\epsilon$-$\delta$ Limit):** As an interior direction $\boldsymbol{\omega}$ approaches any boundary point $\boldsymbol{\omega}_b \in \partial D$, the warp field must converge to the true boundary velocity $\partial_{\boldsymbol{\pi}}\boldsymbol{\omega}_b$:
   $$
   \begin{aligned}
   &\forall \boldsymbol{\omega}_b \in \partial D \quad \text{and} \quad \forall \delta \in \mathbb{R}^+, \quad \exists \epsilon > 0 \quad \text{such that} \\
   &\forall \boldsymbol{\omega} \in D' \text{ with } \|\boldsymbol{\omega} - \boldsymbol{\omega}_b\| < \epsilon \implies \|\mathcal{V}_{\boldsymbol{\pi}}(\boldsymbol{\omega}) - \partial_{\boldsymbol{\pi}}\boldsymbol{\omega}_b\| < \delta
   \end{aligned}
   $$

   Or equivalently in limit notation:
   $$\lim_{\boldsymbol{\omega} \to \boldsymbol{\omega}_b} \mathcal{V}_{\boldsymbol{\pi}}(\boldsymbol{\omega}) = \partial_{\boldsymbol{\pi}}\boldsymbol{\omega}_b, \quad \forall \boldsymbol{\omega}_b \in \partial D$$

The continuity condition guarantees that no spurious interior jump discontinuities are introduced during differentiation. The boundary consistency condition enforces that the field smoothly interpolates the exact boundary motion near silhouettes. Satisfying both conditions guarantees that inserting $\mathcal{V}_{\boldsymbol{\pi}}(\boldsymbol{\omega})$ into the area integral yields an exact, unbiased representation of the boundary derivative.

The equality is required as a limit from the smooth regions; the field need not be defined on the measure-zero boundary itself. These conditions are the central correctness criterion of the paper. A smooth field with the wrong boundary value remains biased, and a field that is correct at a silhouette but discontinuous in the interior cannot be inserted into the area formula above.

#### Valid warp fields for the rendering integral

The smooth boundary interpolation problem of constructing the warp field $\mathcal{V}_{\boldsymbol{\pi}}(\mathbf{x})$ presents a unique challenge in rendering. In many other fields such as geometry processing or numerical computation, it is often possible to identify all the boundaries a priori, and then discretize the interior in order to construct the smooth field. However, in the area-based rendering formulation, the goal is to avoid explicit discontinuity enumeration (like explicit boundary sampling) in the first place.

More concretely, this is a *blind interpolation problem*: the method must construct a valid warp field that can be computed without explicit samples on the boundary.

***Exploiting structure in the scene.*** Bangaru et al.'s approach exploits the manifold structure of the 3D scene, by observing that the derivative of a 3D scene point $\partial_{\boldsymbol{\pi}} \mathbf{x}$ is continuous for all surface points $\mathbf{x} \in \mathcal{X}$. The discontinuities in the visibility term only arise when the geometry is projected to the solid angle space $\mathcal{X} \to \Omega$ of the point where the radiance is being evaluated.

***Selecting the warp field.*** The goal is to define a field $\mathcal{V}_{\boldsymbol{\pi}}(\boldsymbol{\omega})$ for all $\boldsymbol{\omega} \in \Omega$ such that the continuity and boundary consistency conditions are satisfied. Bangaru et al.'s strategy is to construct a field that satisfies the boundary consistency, but is not necessarily continuous, by differentiating the ray-geometry intersection procedure.

The rendering integral maps a solid angle $\boldsymbol{\omega}$ at position $\mathbf{x}$ to a scene point $\mathbf{y}$ through the ray-scene intersection operator, denoted $\mathbf{y} = \text{INTERSECT}(\mathbf{x}, \boldsymbol{\omega}; \boldsymbol{\pi})$. Specifically, the derivatives of the intersection function with respect to the scene parameters $\boldsymbol{\pi}$ serve as the initial (invalid) warp field, obtained by automatically differentiating the intersection function to get $\mathbf{y}, \partial_{\boldsymbol{\pi}} \mathbf{y}, \partial_{\boldsymbol{\omega}} \mathbf{y} = \text{DIFF-INTERSECT}(\mathbf{x}, \boldsymbol{\omega}; \boldsymbol{\pi})$. Concretely, the direct warp field is:

$$\mathcal{V}_{\boldsymbol{\pi}}^{(\text{direct})}(\boldsymbol{\omega}) = \frac{\partial_{\boldsymbol{\pi}} \mathbf{y}}{\partial_{\boldsymbol{\omega}} \mathbf{y}}.$$

> **Errata note.** The published version of the paper writes this denominator with a Jacobian-determinant symbol, $\vert\partial_{\boldsymbol{\omega}} \mathbf{y}\vert$. The authors' errata (October 2022) states that the determinant symbol should not be there. When the quantities are multi-dimensional, numerator and denominator must be treated as matrices. My reading of this: $\partial_{\boldsymbol{\omega}} \mathbf{y}$ is the Jacobian that maps a 2D change of direction to a displacement of the hit point on the surface. The warp is the direction change produced by the point's motion $\partial_{\boldsymbol{\pi}} \mathbf{y}$. Only the part of that motion perpendicular to the ray changes the direction, so equivalently $\mathcal{V} = \frac{\partial \boldsymbol{\omega}}{\partial \mathbf{y}}\,\partial_{\boldsymbol{\pi}} \mathbf{y}$ with $\boldsymbol{\omega} = (\mathbf{y}-\mathbf{x})/\lVert \mathbf{y}-\mathbf{x} \rVert$; restricted to the tangent plane, $\partial \boldsymbol{\omega}/\partial \mathbf{y}$ is the inverse of $\partial_{\boldsymbol{\omega}} \mathbf{y}$. This is a matrix "division", not a division by a scalar determinant. The same expression appears in Algorithms 2 and 3 below, and I have written it there in the corrected form as well.

Dividing by the directional derivative $\partial_{\boldsymbol{\omega}} \mathbf{y}$ converts the motion of the scene point $\partial_{\boldsymbol{\pi}} \mathbf{y}$ (a displacement on the surface) into the corresponding motion of the direction $\boldsymbol{\omega}$ (a displacement on the sphere). Its role is similar to the *geometry* term that converts between solid-angle and area formulations in path-space rendering methods, except that here it maps a derivative rather than the radiance.

The warp field $\mathcal{V}_{\boldsymbol{\pi}}^{(\text{direct})}(\boldsymbol{\omega})$ satisfies the boundary consistency criterion, since at the points close to the boundary, the derivative $\frac{\partial_{\boldsymbol{\pi}} \mathbf{y}}{\partial_{\boldsymbol{\omega}} \mathbf{y}}$ approaches the boundary derivative $\partial_{\boldsymbol{\pi}} \boldsymbol{\omega}_b$.

{{< figure src="/images/diff-rendering/warparea/derivative_field.svg" id="fig-warparea-derivative-field" caption="Projecting the derivative field. (a) and (b) illustrate the difference between a directional derivative $\partial_{\boldsymbol{\omega}}\mathbf{y}$ and the parametric derivative $\partial_{\boldsymbol{\pi}}\mathbf{y}$, since these are important components in their derivation. (a) also shows that the parametric derivative is continuous at points on surface $\mathbf{y}$. (c) shows the computation of the parametric derivative of a point in solid angle space $\Omega$ in terms of the derivatives of the associated scene point $\mathbf{y}$, which they have easy access to. As illustrated, the Jacobian term of the transformation $\boldsymbol{\omega} \to \mathbf{y}$ is used to find the projected version of the parametric derivative. (Image by Bangaru et al. [[8]](#ref-8))" width="100%" >}}

Intuitively, this states that the rate at which a given point $\boldsymbol{\omega}$ moves is equal to the motion of the corresponding 3D point adjusted by the Jacobian of the projection between the spaces ({{< figref "fig-warparea-derivative-field" >}}). Unfortunately, this warp field is *not* valid since it breaks the continuity criterion. For example, consider two angles close together on either side of a boundary, but which intersect different surfaces, and therefore have very different warps.

The discontinuity of the warp field $\mathcal{V}_{\boldsymbol{\pi}}^{(\text{direct})}(\boldsymbol{\omega})$ is also why it is difficult to differentiate the visibility function. In general, for a discontinuity in the visibility function, only one side is representative of the edge. Evaluating the warp at a point on the other side of the discontinuity yields the motion of a completely independent 3D point. Still, in order to create a continuous warp, the field must somehow be made continuous.

Bangaru et al.'s solution is to convolve the direct warp field with weights that ensure boundary consistency. This rectifies the underlying discontinuous field $\mathcal{V}_{\boldsymbol{\pi}}^{(\text{direct})}(\boldsymbol{\omega}')$ to produce a smooth and continuous field $\mathcal{V}_{\boldsymbol{\pi}}^{(\text{filtered})}(\boldsymbol{\omega}; w)$:

$$\mathcal{V}_{\boldsymbol{\pi}}^{(\text{filtered})}(\boldsymbol{\omega}; w) = \frac{\int_{\Omega'} w(\boldsymbol{\omega}, \boldsymbol{\omega}') \mathcal{V}_{\boldsymbol{\pi}}^{(\text{direct})}(\boldsymbol{\omega}') \mathrm{d}\boldsymbol{\omega}'}{\int_{\Omega'} w(\boldsymbol{\omega}, \boldsymbol{\omega}') \mathrm{d}\boldsymbol{\omega}'}.$$

{{< figure src="/images/diff-rendering/warparea/warp_formulation.svg" id="fig-warparea-formulation" caption="Warp field formulation. Bangaru et al. apply the divergence theorem that shows the equivalence between the boundary integral of Reynolds transport theorem and their area integral. The theorem relates the outgoing flux at the boundary $\partial_{\boldsymbol{\pi}}\boldsymbol{\omega}$ to the divergence of a warp field $\mathcal{V}_{\boldsymbol{\pi}}(\boldsymbol{\omega})$ over the domain. Unlike the reparameterization technique [Loubet et al. 2019], which uses a uniform rotation to reparameterize the domain, their method produces a spatially varying warp for which this equivalence holds. This introduces a divergence term that intuitively moves the boundary contribution into the interior of the derivative, where it can be computed using standard Monte Carlo rendering. (Image by Bangaru et al. [[8]](#ref-8))" width="100%" >}}


Next, the question is how to choose the weights $w$ such that boundary consistency is preserved.

***Boundary-aware convolution.*** It is not immediately obvious what the weights should be. As a counter example, a warp field obtained using weights from a normal distribution deviates heavily from the true warp at the boundary, and this field is still not valid since it violates boundary consistency. The warp at a point very close to the boundary would be the average of the warp on both sides, which is not, in general, equal to (or even close to) the warp at the boundary.

{{< figure src="/images/diff-rendering/warparea/boundary_aware_convolution.svg" id="fig-warparea-harmonic-conv" caption="Boundary-aware convolution. (a) The form of the warp $\mathcal{V}_{\boldsymbol{\pi}}^{\text{direct}}$ obtained by using the ray-scene intersection function to transform the domain $\boldsymbol{\omega}$. It is discontinuous at the silhouettes (shown using blue circles) but it is equal to the correct derivative at the boundary (denoted by green lines). (b) The warp field $\mathcal{V}_{\boldsymbol{\pi}}^{\text{Gaussian}}$ produced by convolving the warp field using a Gaussian kernel. This field is continuous and smooth everywhere, but it does not match the true derivative at the boundary. More specifically, in this case the warp at the boundary is an average of the warp on either side of the boundary, only one of which is representative of the warp at the boundary. (c) Bangaru et al.'s proposed convolution method $\mathcal{V}_{\boldsymbol{\pi}}^{\text{harmonic}}$ uses inverse distance weights to force the field to match the true warp at the boundary. The resulting warp field is both continuous and consistent at the boundary. (Image by Bangaru et al. [[8]](#ref-8))" width="100%" >}}


The weights need to converge to the derivative at points close to the boundary to produce a valid interpolation. That is, $w(\boldsymbol{\omega}, \boldsymbol{\omega}')$ should grow to infinity when $\boldsymbol{\omega}$ is on the boundary while $\boldsymbol{\omega}'$ approaches $\boldsymbol{\omega}$. The weight should also be small when $\boldsymbol{\omega}$ is far from the boundary. Drawing inspiration from harmonic interpolation, Bangaru et al. select weights using the inverse distance to the boundaries.

Unfortunately, the true distance to the nearest boundary point is unknown because finding the boundary is difficult. Instead, the paper introduces the concept of a *boundary-test* $\mathcal{B}(\boldsymbol{\omega}')$, which serves as a weaker definition of a boundary. $\mathcal{B}(\boldsymbol{\omega}')$ is essentially a soft indicator function which takes zero value at the boundary and non-negative everywhere else, i.e., $\boldsymbol{\omega}' \in \partial\Omega \implies \mathcal{B}(\boldsymbol{\omega}') = 0$. This is the only key requirement that $\mathcal{B}(\boldsymbol{\omega}')$ needs to satisfy, which gives great flexibility over its form. 

The harmonic weights then take the form:

$$w^{(\text{harmonic})}(\boldsymbol{\omega}, \boldsymbol{\omega}') = \frac{1}{\left( \mathcal{D}(\boldsymbol{\omega}, \boldsymbol{\omega}') + \mathcal{B}(\boldsymbol{\omega}') \right)}$$

where $\mathcal{D}(\boldsymbol{\omega}, \boldsymbol{\omega}')$ is the distance between $\boldsymbol{\omega}$ and $\boldsymbol{\omega}'$. The paper uses the von-Mises Fisher distance $\mathcal{D}(\boldsymbol{\omega}, \boldsymbol{\omega}') = e^{\kappa (1 - \langle\boldsymbol{\omega}, \boldsymbol{\omega}'\rangle)} - 1$, but any smooth function that satisfies $\mathcal{D}(\boldsymbol{\omega}, \boldsymbol{\omega}) = 0$ can be used.

These weights satisfy the handy asymptotic property that in the limit where a point $\boldsymbol{\omega}^{(b)}$ approaches a boundary (denoted by $\partial\Omega$),

$$\lim_{\boldsymbol{\omega}^{(b)} \to \partial\Omega} \frac{w(\boldsymbol{\omega}^{(b)}, \boldsymbol{\omega})}{\int_{\Omega'} w(\boldsymbol{\omega}^{(b)}, \boldsymbol{\omega}')} = \delta(\vert{}\boldsymbol{\omega}^{(b)} - \boldsymbol{\omega}\vert{}),$$

where $\delta(\cdot)$ is the Dirac delta function. This implies that for a point $\boldsymbol{\omega}^{(b)}$ very close to the boundary, the weights are such that the resulting warp at $\boldsymbol{\omega}^{(b)}$ is equal to the direct warp. As shown above, the direct warp is consistent at the boundaries, which implies that the convolution with harmonic weights is also consistent. 

The analysis uses a limit near the boundary and not the boundary itself, since the warp field only needs to be defined in the smooth interior region $\Omega - \partial\Omega$. This allows the warp field to be undefined at points on the boundary, and the proposed harmonic weights are infinite at such points.

***Pixel prefiltering.*** While, in principle, this method could handle discontinuous pixel prefiltering such as a box filter, Bangaru et al. always opt for a continuous filter. For a discontinuous filter, the pixel filter integral $\int_A f(\boldsymbol{\omega})\mathrm{d}\boldsymbol{\omega}$ over the pixel support $A$ needs to take the discontinuity at the support's boundary into account for the divergence theorem to hold. This means the boundary test $\mathcal{B}(\boldsymbol{\omega}')$ needs to return $0$ at such boundaries. To simplify the boundary test implementation, the paper always uses a Gaussian pixel filter truncated at a radius of 4 times the standard deviation, where the kernel contribution is indistinguishable from the floating point error.


#### Relation to the Reparameterization Method

Before moving to the Monte Carlo sampling algorithm for solving the harmonic convolution integral, Bangaru et al. discuss the relation of their method to Loubet et al.'s reparameterization.

Although the area form of the boundary term is derived in a different way, Loubet et al.'s method of transforming the samples using a rotation is actually a special case of this formulation. Bangaru et al. show that it can be interpreted as applying a particular warp field that does *not* satisfy the boundary consistency requirement, thus introducing bias to the result.

The reparameterization method applies a transformation $\mathbf{x} = \mathcal{T}(\mathbf{y}; \boldsymbol{\pi})$ in an attempt to remove the discontinuities of the integral:

$$\mathbb{I} = \int f(\mathbf{x}; \boldsymbol{\pi})\mathrm{d}\mathbf{x} = \int f(\mathcal{T}(\mathbf{y}; \boldsymbol{\pi}); \boldsymbol{\pi}) \left\vert{} \partial_\mathbf{y} \mathcal{T}(\mathbf{y}; \boldsymbol{\pi}) \right\vert{} \mathrm{d}\mathbf{y}$$

Bangaru et al. prove that this transformation can be converted to an equivalent warp field $\mathcal{V}_{\boldsymbol{\pi}}(\mathbf{x})$ using the relationship,

$$\mathcal{V}_{\boldsymbol{\pi}}(\mathbf{x}) = \left[ \partial_{\boldsymbol{\pi}} \mathcal{T}(\mathbf{x}; \boldsymbol{\pi}) \right]_{\boldsymbol{\pi} = \boldsymbol{\pi}_0},$$

where $\boldsymbol{\pi}_0$ is the point at which the derivative is to be computed.

Given a warp field, it can also be converted back into a transformation by finding a solution for the right-hand side of this differential equation. There exist many possibilities for $\mathcal{T}(\mathbf{x}; \boldsymbol{\pi})$'s basic form, depending on the coordinate system (e.g., linear solutions for 2D Euclidean or rotational solutions for 3D unit-sphere coordinate systems). The rotational solution represents the basic transformation that Loubet et al. uses.

Denoting the rotational solutions by $\mathcal{R}(\boldsymbol{\omega}; \boldsymbol{\pi})$, this limits the set of possible transformations to those with a unit Jacobian $\vert{}\partial_{\boldsymbol{\omega}} \mathcal{R}(\boldsymbol{\omega}; \boldsymbol{\pi})\vert{} = 1$, independent of $\boldsymbol{\pi}$. It follows that the corresponding warp satisfies $\nabla_{\boldsymbol{\omega}} \cdot \mathcal{V}_{\boldsymbol{\pi}}(\boldsymbol{\omega}) = 0$. Unfortunately, this means that simple rotation-based reparameterization cannot always be a valid warp, as some scenarios explicitly require a non-zero divergence.

Loubet et al. recognize this drawback and propose a more complex transformation that samples nearby rays using a von-Mises Fisher distribution (spherical analog of the Gaussian) and constructs a transformation that is the average of these rotations. This can generally be expressed using $\mathcal{R}'(\boldsymbol{\omega}; \boldsymbol{\pi}) = \int k(\boldsymbol{\omega}, \boldsymbol{\omega}') \mathcal{R}(\boldsymbol{\omega}'; \boldsymbol{\pi})$. Since the transformation and the warp field are linearly related, the warp field of a convolved transformation $\mathcal{V}_{\boldsymbol{\pi}}'(\mathbf{x}) = [\partial_{\boldsymbol{\pi}} \mathcal{R}'(\boldsymbol{\omega}; \boldsymbol{\pi})]_{\boldsymbol{\pi}=\boldsymbol{\pi}_0}$ is equivalent to the convolution over the warp field of the original transformation $\mathcal{V}_{\boldsymbol{\pi}}'(\mathbf{x}) = \int k(\boldsymbol{\omega}, \boldsymbol{\omega}') \mathcal{V}_{\boldsymbol{\pi}}(\mathbf{x})$. This leads to a scenario where the resulting transformation is smooth but fails to meet the boundary consistency criterion.

To compensate for this bias, Loubet et al. introduce a heuristic on top of this convolution. Since the heuristic involves discrete operations such as sorting and comparing object IDs, it is difficult to analytically express the resulting warp field and study its properties.

#### Monte Carlo Estimation of the Derivative

With the theory of area sampling and the formulation for the convolutional warp field established, the next step is to develop a Monte Carlo estimator for the divergence area integral. 

Because the convolutional warp field is *itself* an integral, a **nested Monte Carlo estimator** is required. The process works as follows: a primary sample $\boldsymbol{\omega}$ is first generated for the outer divergence integral, and then a set of auxiliary samples $\{\boldsymbol{\omega}_1' \cdots \boldsymbol{\omega}_N'\}$ is generated to estimate the inner convolution integral precisely at $\boldsymbol{\omega}$. 

{{< figure src="/images/diff-rendering/warparea/overview.svg" id="fig-warparea-overview" caption="Bangaru et al.'s algorithm first samples a ray $\boldsymbol{\omega}$ based on simple path tracing. To compute the boundary contribution to the derivative, they need to estimate the warp function at this point. To achieve this, their method samples a certain number $N'$ of auxiliary rays around this sample $\boldsymbol{\omega}$ using the von-Mises Fisher distribution. They then compute the boundary test at each auxiliary sample $B(\boldsymbol{\omega}')$ based on surface normals. These boundary values are further processed to produce weights for the samples. Their final step computes the weighted average of the direct warp $\mathcal{V}_{\boldsymbol{\pi}}^{\text{direct}}$ at the auxiliary samples to produce estimates for the warp field $\mathcal{V}_{\boldsymbol{\pi}}$ and its divergence $\nabla_{\boldsymbol{\omega}} \cdot \mathcal{V}_{\boldsymbol{\pi}}$ at the primary sample. (Image by Bangaru et al. [[8]](#ref-8))" width="100%" >}}

A major mathematical hurdle arises here: the convolution integral of the warp field contains a division for normalization. A naïve Monte Carlo estimator of the reciprocal of an integral is inherently **biased**, because the expected value of a reciprocal is not equal to the reciprocal of the expected value ($\mathbb{E}[1/f] \neq 1/\mathbb{E}[f]$). 

Fortunately, an unbiased Monte Carlo estimator can be constructed from a consistent one using Russian Roulette de-biasing. 

##### Estimating the Warp Field $\mathcal{V}_{\boldsymbol{\pi}}(\cdot)$

The goal is to estimate the divergence area integral, whose integrand is:
$$(\nabla_{\boldsymbol{\omega}} f(\boldsymbol{\omega}; \boldsymbol{\pi})) \cdot \mathcal{V}_{\boldsymbol{\pi}}(\boldsymbol{\omega}) + \left(\nabla_{\boldsymbol{\omega}} \cdot \mathcal{V}_{\boldsymbol{\pi}}(\boldsymbol{\omega})\right) f(\boldsymbol{\omega}; \boldsymbol{\pi}) \mathrm{d}\boldsymbol{\omega}$$

For each direction sample $\boldsymbol{\omega}$ for the outer divergence integral, $N'$ auxiliary directions $\boldsymbol{\omega}_i'$ are sampled to estimate the warp field $\mathcal{V}_{\boldsymbol{\pi}}(\boldsymbol{\omega})$. The warp field relies on a kernel of harmonic weights. While the distribution of these weights depends on the configuration of silhouette edges, it is heavily correlated with a normal distribution centered exactly at the outer directional sample $\boldsymbol{\omega}$. 

Therefore, Bangaru et al. importance-sample from a normal distribution around the outer directional sample. For spherical or hemispherical sampling, the von Mises-Fisher (vMF) distribution is used.

If we use a finite, fixed number of auxiliary rays $N'$, the estimator is **consistent** (meaning it converges to the true derivative as $N' \to \infty$) but strictly **biased** due to the division by the integral in the harmonic convolution. In practice, a fixed auxiliary ray count between 4 and 64 provides a highly robust, albeit biased, estimate.
<br>

<div class="paper-algorithm-wrap">
<div class="paper-algorithm-header"><span>Algorithm 1</span><span>Monte Carlo estimator of the derivative (Bangaru et al. <a href="#ref-8">[8]</a>)</span></div>
<table class="paper-algorithm paper-algorithm-auto">
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;"><strong>function</strong> RADIANCE $(\mathbf{x}, \omega_{\text{in}})$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;Sample outgoing radiance direction $\omega$ with incoming direction $\omega_{\text{in}}$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;$\mathbf{y} \leftarrow \text{INTERSECT} (\mathbf{x}, \omega)$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;$L, \partial_\pi L, \partial_\omega L \leftarrow \text{RADIANCE} (\mathbf{y}, \omega)$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;$\hat{\mathcal{V}}_\pi(\omega), \nabla_\omega \cdot \hat{\mathcal{V}}_\pi(\omega) \leftarrow \text{ESTIMATE-WARP} (\omega, \mathbf{y}, N')$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;$\partial_\pi^b \mathbb{I} \leftarrow \langle \partial_\omega L, \hat{\mathcal{V}}_\pi(\omega) \rangle + L \nabla_\omega \cdot \hat{\mathcal{V}}_\pi(\omega)$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;$\widehat{\partial_\pi \mathbb{I}} \leftarrow \partial_\pi^b \mathbb{I} + \partial_\pi L$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;$\hat{\mathbb{I}} \leftarrow f_p(\omega_{\text{in}}, \omega)L$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;$\widehat{\partial_{\omega_{\text{in}}} \mathbb{I}} \leftarrow \partial_{\omega_{\text{in}}} (f_p(\omega_{\text{in}}, \omega)L)$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;<strong>return</strong> $\hat{\mathbb{I}}, \widehat{\partial_\pi \mathbb{I}}, \widehat{\partial_{\omega_{\text{in}}} \mathbb{I}}$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;"><strong>end function</strong></td>
</tr>
</table>
</div>

<br>

<div class="paper-algorithm-wrap">
<div class="paper-algorithm-header"><span>Algorithm 2</span><span>Consistent Monte Carlo estimator of the warp field (Bangaru et al. <a href="#ref-8">[8]</a>)</span></div>
<table class="paper-algorithm paper-algorithm-auto">
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;"><strong>function</strong> ESTIMATE-WARP $(\omega, \mathbf{y}, N')$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;<strong>for</strong> $i \leftarrow (1 \cdots N')$ <strong>do</strong></td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Sample $\omega'_i$ from vMF distribution with mean $\omega$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;$\mathbf{y}'_i, \partial_\pi \mathbf{y}'_i, \partial_\omega \mathbf{y}'_i \leftarrow \text{DIFF-INTERSECT} (\mathbf{x}, \omega'_i)$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;$\mathcal{B}_i \leftarrow \text{BOUNDARY-DISTANCE} (\mathbf{y}'_i)$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;$w_i \leftarrow \frac{1}{(\exp (\kappa-\kappa\langle\omega,\omega'_i\rangle)-1)+\mathcal{B}_i} \big/ \text{PDF}(\omega'_i)$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;$\partial_\omega w_i \leftarrow \left( \partial_\omega \frac{1}{(\exp (\kappa-\kappa\langle\omega,\omega'_i\rangle)-1)+\mathcal{B}_i} \right) \big/ \text{PDF}(\omega'_i)$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;$\mathcal{V}_i^{(1)} \leftarrow \frac{\partial_\pi \mathbf{y}'_i}{\partial_\omega \mathbf{y}'_i}$ <span style="opacity:0.7">(corrected per errata)</span></td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;<strong>end for</strong></td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;$\hat{Z} \leftarrow \sum w_i$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;$\widehat{\partial Z} \leftarrow \sum \partial_\omega w_i$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;$\hat{\mathcal{V}}_\pi(\omega) \leftarrow \frac{\sum \left( w_i \mathcal{V}_i^{(1)} \right)}{\hat{Z}}$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;$\nabla_\omega \cdot \hat{\mathcal{V}}_\pi(\omega) \leftarrow \frac{\sum \langle \partial_\omega w_i, \mathcal{V}_i^{(1)} \rangle}{\hat{Z}} - \frac{\sum w_i \langle \mathcal{V}_i^{(1)}, \widehat{\partial Z} \rangle}{\hat{Z}^2}$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;<strong>return</strong> $\hat{\mathcal{V}}_\pi(\omega), \nabla_\omega \cdot \hat{\mathcal{V}}_\pi(\omega)$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;"><strong>end function</strong></td>
</tr>
</table>
</div>

<br>


##### De-biasing the Estimator

To completely eliminate bias, we utilize a Russian Roulette technique introduced by McLeish, commonly used in Bayesian inference and physically-based rendering. 

The intuition is to take a converging sequence $T_0, T_1, T_2, \dots$ produced by a consistent estimator and construct an infinite series:

$$\hat{T} = T_0 + \sum_{i=1}^{\infty} (T_i - T_{i-1})$$

Since $\hat{T}$ algebraically collapses to $T_\infty$ (the right answer), building an unbiased estimator for this infinite series turns our consistent estimator into a perfectly unbiased one.

<blockquote style="margin: 1.5rem 0; padding: 0.8rem 1.2rem; border-left: 4px solid var(--site-link-color, #1565c0); background: var(--site-blockquote-bg, #f4f6fb); border-radius: 8px;">
<details>
<summary style="cursor: pointer; font-weight: 600;">Step-by-Step Derivation: McLeish Debiasing</summary>
<div style="margin-top: 1rem;">

1. Let $T_i$ be our biased estimate of $1/\mathbb{E}[f]$ using $i$ samples. 
2. Let $\Delta_i = T_i - T_{i-1}$ be the difference between successive estimates.
3. The true value is $T_\infty = T_0 + \sum_{i=1}^{\infty} \Delta_i$.
4. To estimate this infinite sum without infinite compute time, we introduce a random integer $N'$ drawn from a distribution with probability mass function $\mathbb{P}(N'=n) = p_n$, and cumulative survival probability $\mathbb{P}(N' \ge i) = P_i$.
5. We construct the randomized estimator: $\hat{T} = T_0 + \sum_{i=1}^{N'} \frac{\Delta_i}{P_i}$.
6. Taking the expected value of $\hat{T}$, the probabilities cancel out: 
   $\mathbb{E}[\hat{T}] = T_0 + \sum_{i=1}^{\infty} P_i \left( \frac{\Delta_i}{P_i} \right) = T_0 + \sum_{i=1}^{\infty} \Delta_i = T_\infty$.
7. Thus, $\hat{T}$ is entirely unbiased.

</div>
</details>
</blockquote>

To implement this, $N'$ is treated as a random variable following a geometric distribution. For every path bounce, during the auxiliary sampling step, a new $N'$ is sampled for the estimation of the warp field, which makes the derivative estimate unbiased. 

Below are the algorithms detailing both the standard consistent estimator and the fully unbiased Russian Roulette formulation.

<div class="paper-algorithm-wrap">
<div class="paper-algorithm-header"><span>Algorithm 3</span><span>Unbiased Monte Carlo estimator of the warp field (Bangaru et al. <a href="#ref-8">[8]</a>)</span></div>
<table class="paper-algorithm paper-algorithm-auto">
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;"><strong>function</strong> ESTIMATE-WARP-RR $(\omega, \mathbf{y}, p)$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;Draw $N'$ from $\text{Geom}(.; p)$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;<strong>for</strong> $i \leftarrow (1 \cdots N')$ <strong>do</strong></td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Sample $\omega'_i$ from vMF distribution with mean $\omega$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;$\mathbf{y}'_i, \partial_\pi \mathbf{y}'_i, \partial_\omega \mathbf{y}'_i \leftarrow \text{DIFF-INTERSECT} (\mathbf{x}, \omega'_i)$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;$\mathcal{B}_i \leftarrow \text{BOUNDARY-DISTANCE} (\mathbf{y}'_i)$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;$w_i \leftarrow \frac{1}{(\exp (\kappa-\kappa\langle\omega,\omega'_i\rangle)-1)+\mathcal{B}_i} \big/ \text{PDF}(\omega'_i)$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;$\partial_\omega w_i \leftarrow \left( \partial_\omega \frac{1}{(\exp (\kappa-\kappa\langle\omega,\omega'_i\rangle)-1)+\mathcal{B}_i} \right) \big/ \text{PDF}(\omega'_i)$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;$\mathcal{V}_i^{(1)} \leftarrow \frac{\partial_\pi \mathbf{y}'_i}{\partial_\omega \mathbf{y}'_i}$ <span style="opacity:0.7">(corrected per errata)</span></td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;$\hat{Z}_i \leftarrow \hat{Z}_{i-1} + w_i$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;$\widehat{\partial Z}_i \leftarrow \widehat{\partial Z}_{i-1} + \partial_\omega w_i$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;$\hat{T}_i \leftarrow \frac{1}{\hat{Z}_i} - \frac{1}{\hat{Z}_{i-1}}$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;$\widehat{\partial T}_i \leftarrow \frac{\widehat{\partial Z}_i}{\hat{Z}_i^2} - \frac{\widehat{\partial Z}_{i-1}}{\hat{Z}_{i-1}^2}$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;<strong>end for</strong></td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;$\hat{T} \leftarrow \sum \frac{\hat{T}_i}{\text{Geom}(i; p)}$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;$\widehat{\partial T} \leftarrow \sum \frac{\widehat{\partial T}_i}{\text{Geom}(i; p)}$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;$\hat{\mathcal{V}}_\pi(\omega) \leftarrow \frac{\sum \left( w_i \mathcal{V}_i^{(1)} \right)}{\hat{Z}}$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;$\nabla_\omega \cdot \hat{\mathcal{V}}_\pi(\omega) \leftarrow \sum \langle \partial_\omega w_i, \mathcal{V}_i^{(1)} \rangle \hat{T} - \sum w_i \langle \mathcal{V}_i^{(1)}, \widehat{\partial T} \rangle$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;">&nbsp;&nbsp;&nbsp;&nbsp;<strong>return</strong> $\hat{\mathcal{V}}_\pi(\omega), \nabla_\omega \cdot \hat{\mathcal{V}}_\pi(\omega)$</td>
</tr>
<tr style="border: none !important;">
<td style="border: none !important; padding: 2px 0 !important; text-align: left;"><strong>end function</strong></td>
</tr>
</table>
</div>

<br>

*(Note: $\text{Geom}(i; p)$ in Algorithm 3 denotes the survival probability $\mathbb{P}(N' \ge i)$ used in the derivation above, not the geometric probability mass function. Also note that in practice, using the consistent version with a high $N'$ to reduce bias is often faster than Russian Roulette, since a dynamic number of auxiliary rays per path vertex causes GPU thread divergence and dynamic memory allocation).*

##### Variance Reduction

Even when unbiased, some parts of this estimator exhibit exceptionally high variance if used without explicit variance reduction. Surprisingly, *smooth* regions suffer significantly due to the structural variation of both the harmonic weights and the warp field divergence.

To understand why, consider an infinite, flat emitter facing the camera directly, where the scene parameter $\pi$ is its spatial translation. Since it faces the camera uniformly, the expected gradient of the image is exactly 0. However, the spatial weight derivatives $\nabla_{\boldsymbol{\omega}} w(\boldsymbol{\omega}, \boldsymbol{\omega}')$ evaluated at individual samples can be extremely large depending on their location relative to the distribution center. Thus, the estimator bounces around wildly with high variance, even in a scene with zero geometric complexity and a true gradient of 0.

**Antithetic Variates.**
To counter this, Bangaru et al. apply *antithetic variates*, pairing each auxiliary sample with its 180°-rotated counterpart about the distribution center. The resulting pair is negatively correlated, so when averaged, the symmetric noise components of the harmonic weight derivatives cancel each other, dramatically collapsing variance in smooth regions.

**Control Variates.** When the underlying geometry is at an angle (so the warp field varies approximately linearly rather than uniformly), antithetic variates alone are insufficient. In this regime, the intersection derivative $\partial_\pi \boldsymbol{\omega}$ varies linearly, and the divergence of a locally planar surface can be computed analytically. Bangaru et al. use this closed-form linear approximation as a control variate, subtracting its known-mean residual from the Monte Carlo estimator to absorb the dominant source of noise without introducing bias. Together, antithetic and control variates are particularly important for the low sample counts typical of iterative inverse rendering.

#### How Little the Boundary Test Has to Do

Before turning to limitations, one structural observation from the paper's Appendix B is worth extracting, because it explains why such a loose boundary test suffices. Writing $Z(\boldsymbol{\omega})=\int w(\boldsymbol{\omega},\boldsymbol{\omega}')\,\mathrm d\boldsymbol{\omega}'$ for the normalisation of the convolution, the quotient rule gives

$$
\nabla_{\boldsymbol{\omega}}\!\cdot\mathcal{V}_{\boldsymbol{\pi}} = \frac{\int \left\langle\partial_{\boldsymbol{\omega}}w, \mathcal{V}_{\boldsymbol{\pi}}^{\mathrm{direct}}\right\rangle \,\mathrm d\boldsymbol{\omega}'}{Z} - \frac{\left(\int w\mathcal{V}_{\boldsymbol{\pi}}^{\mathrm{direct}}\,\mathrm d\boldsymbol{\omega}'\right) \cdot\partial_{\boldsymbol{\omega}}Z}{Z^2}.
$$

Only the derivative of $w$ with respect to the *primary* direction $\boldsymbol{\omega}$ appears. Therefore $\mathcal{B}(\boldsymbol{\omega}')$ itself need not be differentiable, or even continuous, across visibility boundaries: a differentiable distance function $\mathcal{D}(\boldsymbol{\omega},\boldsymbol{\omega}')$ alone is enough to keep the divergence finite at interior points. This is what makes the boundary test cheap to design for a new geometric representation.

#### Generalization and Limitations

With that in place, the paper is explicit about where its unbiasedness guarantee does and does not apply:

- **Implicit edges.** The triangle-mesh boundary test $\mathcal{B}$ relies on face normals and open/silhouette edges. It does not automatically detect **implicit edges** created by triangle self-intersections, where geometric boundaries do not coincide with mesh edges. Near such intersections, $\mathcal{B}$ fails to vanish, so the convolution averages neighbouring warps rather than applying singular weights. The result remains visually accurate and behaves much like Loubet et al., but the field loses its strict boundary-consistency guarantee and the method is no longer provably unbiased.
- **Unbounded work.** The Russian-roulette estimator has theoretically unbounded work and storage, so in practice it must be truncated (the paper caps $N' \leq 512$). The resulting truncation bias is normally indistinguishable from floating-point error, but can become non-negligible depending on the kernel size and memory limits.
- **Incoherent workload.** Because each path vertex may draw a different number of auxiliary rays, the debiased variant produces thread divergence and dynamic allocation that complicate GPU parallelism. This is a large part of why the fixed-$N'$ consistent estimator is preferred in practice.
- **Domain extensions.** The divergence argument extends in principle to motion blur and depth of field by enlarging the integration domain and redefining $\mathcal{B}$. Extension to path space is less immediate, since a single path-space point can cross several occluders and the correct boundary definition in that setting remains open.
- **Universal boundary test.** The method augments a unidirectional path tracer and naturally supports secondary transport, but the paper does not claim its particular triangle boundary test is universal. Other representations (SDFs, Bézier curves) require their own test satisfying the same limiting condition.


---

### Projective Sampling for Differentiable Rendering of Geometry (Zhang et al., 2023)

Boundary-sampling methods like Li et al.'s edge sampling place additional Monte Carlo samples directly on silhouettes, while the reparameterization methods above trade that explicit search for a warp field that absorbs the boundary term into the interior integral. Zhang, Roussel, and Jakob (2023) [[5]](#ref-5) propose a hybrid of the two: instead of building a dedicated sampler for the boundary, or reparameterizing the whole domain, they *repurpose* the ordinary primal samples that a path tracer already generates (BSDF, emitter, and MIS samples) by *projecting* each resulting ray segment onto a nearby silhouette. Whatever primal sampling strategy is good for the image is thereby automatically put to work on its derivative too.

{{< figure src="/images/diff-rendering/projective_sampling/overview.svg" id="fig-projective-overview" caption="**High-level overview.** **(a)** Rendering of a bunny with translation parameter $\boldsymbol{\pi}$. Increasing the value of $\boldsymbol{\pi}$ brightens the partially shadowed surface position $\mathbf{x}_a$. Image **(b)** shows the spherical integral that determines the reflectance at $\mathbf{x}_a$, which shows how increasing $\boldsymbol{\pi}$ shifts the silhouettes (red curves) towards the left and reveals more of the partially blocked light source. To account for this effect during differentiation, one can place additional Monte Carlo samples directly onto the boundary by generating tangential path segments $(\mathbf{x}_a, \mathbf{x}_b, \mathbf{x}_c)$. Zhang et al.'s method leverages standard primal sampling techniques to find relevant parts of this boundary. The example in **(c)** shows a sample from a direct illumination strategy (blue) that was ultimately unsuccessful due to occlusion. Their method takes this segment and projects it onto a nearby silhouette. (Image by Zhang et al. [[5]](#ref-5))" width="100%" >}}

#### A Local Boundary Integral

To place Projective Sampling in context, consider the path-space differentiable rendering approach of Zhang et al. (2020) [[9]](#ref-9), which explicitly samples points on silhouette edges and connects them to full light paths to handle secondary visibility. Finding these relevant edges in a complex 3D scene is computationally demanding, often requiring the construction of heavy auxiliary data structures (such as spatio-angular photon maps) prior to rendering to guide samples toward important boundaries. *(For the complete derivation of the path-space framework, please see Zhang et al. (2020) [[9]](#ref-9)).*

The theoretical starting point for Zhang et al. (2023) is this same path-space formulation, which decouples the effect of boundaries from their interior. Expressed with respect to a path segment $(\mathbf{x}_a, \mathbf{x}_c)$, the change in pixel intensity due to visibility changes with respect to a scene parameter $\boldsymbol{\pi}$ (the boundary part of the derivative; the interior part is handled separately) states:

$$
\begin{equation}
\left(\frac{\partial I}{\partial \boldsymbol{\pi}}\right)_{\text{boundary}} = \int_{\mathcal{A}} \int_{\mathcal{B}(\mathbf{x}_a)} L_i(\mathbf{x}_a, \mathbf{x}_c)\, G(\mathbf{x}_a, \mathbf{x}_c)\, W_i(\mathbf{x}_c, \mathbf{x}_a) \left(\partial_{\boldsymbol{\pi}} \mathbf{x}_c \cdot \mathbf{n}_c\right) \mathrm{d}l(\mathbf{x}_c)\, \mathrm{d}A(\mathbf{x}_a)
\label{eq:zhang2020_boundary}
\end{equation}
$$

The integral is over segments $(\mathbf{x}_a, \mathbf{x}_c)$ that make contact with surface boundary along the way. The domain $\mathcal{B}(\mathbf{x}_a)$ describes the "shadow" of this boundary and is further composed of $\mathcal{B}(\mathbf{x}_a) = \cup_i \mathcal{B}_i(\mathbf{x}_a)$ (one set $\mathcal{B}_i$ per edge) when the scene consists of discrete geometry. $L_i$ and $W_i$ refer to incident radiance and importance, and $G$ is the standard geometric term. The inner product measures the perpendicular speed of the "shadow" at $\mathbf{x}_c$.

In earlier path-space formulations, the final boundary integral expressions retained implicit derivatives through ray-tracing operations evaluated via automatic differentiation, which obscured potential analytical simplifications.

Zhang et al. (2023) re-derive the boundary integral into an explicit local formulation for both perimeter and interior components, yielding the following reduced expression:

$$
\begin{aligned}
\left(\frac{\partial I}{\partial \boldsymbol{\pi}}\right)_{\text{boundary}} &= \underbrace{{\color{#e69138}\int_{\partial\mathcal{A}}\int_{\mathcal{S}^2} L_d(\mathbf{x}_b, \boldsymbol{\omega})\, W_i(\mathbf{x}_b, \boldsymbol{\omega})\, \sin\phi\, \left(\partial_{\boldsymbol{\pi}} \mathbf{x}_b \cdot \mathbf{n}_b\right) \mathrm{d}\boldsymbol{\omega}\, \mathrm{d}l(\mathbf{x}_b)}}_{\text{Perimeter}} \\
&\quad + \underbrace{{\color{#0f85a5}\int_{\mathcal{A}}\int_{\mathcal{S}^1} L_d(\mathbf{x}_b, \phi)\, W_i(\mathbf{x}_b, \phi)\, \kappa(\phi)\, \left(\partial_{\boldsymbol{\pi}} \mathbf{x}_b \cdot \mathbf{n}_b\right) \mathrm{d}\phi\, \mathrm{d}A(\mathbf{x}_b)}}_{\text{Interior}}
\end{aligned}
$$

The term $L_d$ stands for the radiance difference between foreground and background $L_d(\mathbf{x}_b, \boldsymbol{\omega}) = L_o(\mathbf{x}_b, \boldsymbol{\omega}) - L_i(\mathbf{x}_b, -\boldsymbol{\omega})$. In the perimeter term (top integral), $\phi$ is the angle between $\boldsymbol{\omega}$ and the boundary tangent $\mathbf{t}_b$. The boundary normal $\mathbf{n}_b$ there is chosen perpendicular to the ray, along $\mathbf{t}_b \times \boldsymbol{\omega}$ (supplemental material of [[5]](#ref-5)). In the interior term, the angle $\phi \in \mathcal{S}^1$ parameterizes all relevant quantities over tangential directions at the surface position $\mathbf{x}_b$, and $\kappa(\phi)$ denotes the normal curvature. 

{{< figure src="/images/diff-rendering/projective_sampling/formulation.svg" id="fig-projective-formulation" caption="**Formulations and terms of the boundary integral.** Visibility-related derivatives arise from the perimeter (e.g., discrete edges of a triangle mesh) and the interior of shapes (e.g. the surface of an ellipsoid). Path-space methods compute an integral over tangential path segments to account for them. Decomposing the integration domain (blue and orange sets) reveals different formulations: **(a)** For the perimeter component, one can integrate over source points $\mathbf{x}_a \in \mathcal{A}$ and the “shadow” $\mathbf{x}_c \in \mathcal{B}_i(\mathbf{x}_a)$ cast by a discrete edge $i$. **(b)** This also generalizes to the interior, but parameterizing and sampling the projected boundary $\mathcal{B}(\mathbf{x}_a)$ is difficult in general. **(c)** The local formulation instead evaluates a spherical integral at boundaries $\mathbf{x}_b \in \partial\mathcal{A}$ without explicit consideration of the neighboring vertices $\mathbf{x}_a$ and $\mathbf{x}_c$. **(d)** The interior can be handled analogously but requires a different partition into an integral over surface positions (orange) and tangential directions (blue). Zhang et al. propose a new local boundary integral that accounts for this component. (Image by Zhang et al. [[5]](#ref-5))" width="100%" >}}

The following aspects are noteworthy:

1. **Locality:** Neither term involves the complex non-local domain $\mathcal{B}(\mathbf{x}_a)$.
2. **Absence of the Geometric Term:** Contrasting with \eqref{eq:zhang2020_boundary}, the geometric term $G$ is absent in both integrals, which means that variance arising from this factor can be avoided in Monte Carlo methods.
3. **Shape Specialization:** When the scene geometry is smooth and closed, $\partial\mathcal{A} = \emptyset$ removes the first term. Polygonal meshes do not have curved interior ($\kappa=0$) and hence do not require the second term.
4. **Resemblance to Rendering Equation:** The sine (perimeter) and curvature (interior) terms resemble the cosine factor in the rendering equation. The influence of an edge with tangent $\mathbf{t}_b$ exerted in direction $\boldsymbol{\omega}$ tends to zero as $\mathbf{t}_b \to \boldsymbol{\omega}$, since the edge becomes invisible. Likewise, the curvature term accounts for foreshortening in the mapping between silhouette positions and scene positions observing this silhouette.

#### Sampling Strategies and Guiding

Because the method consumes ordinary primal samples, the first question is which primal distributions to feed it. Zhang et al. find that the established intuition transfers directly: projected BSDF sampling fails to produce enough silhouette samples in rough reflections, projected emitter sampling has the mirror-image problem in smooth reflections, and combining both through multiple importance sampling behaves analogously to the primal setting.

The projection also does not have to be exact. Since the projected samples only *guide* a subsequent integration phase that accounts for all surface positions simultaneously, it suffices to find an approximate boundary segment $\mathbf{x}'_a \to \mathbf{x}'_b$ near the original $\mathbf{x}_a \to \mathbf{x}_b$, allowing the origin to shift slightly as well. This buys two practical freedoms: when a projection fails outright, the tentative endpoint can be snapped to the nearest local boundary and paired with the tangential direction closest to the original; and when a projection needs root-finding, the iteration can stop after a few steps rather than converging to machine precision. The first reduces variance, the second reduces the cost of building the guiding distribution.

Given a set of projected samples, the next step is condensing them into a structure that supports efficient sampling and density evaluation. For polygonal meshes the boundary sample space is three-dimensional: a single parameter $t \in [0,1]$ enumerating the mesh edges $\partial\mathcal{A}$, plus a direction $(\theta, \phi)$.

***Grid-based guiding.*** The simplest option is a dense 3D density grid over $(t, \theta, \phi)$, which is also what the path-space method of Zhang et al. (2020) [[9]](#ref-9) (PSDR) relies on. Grids have one attractive property: the projection can accumulate density straight into voxels without ever storing the samples, which allows high-quality statistics in memory-constrained settings. The cost is that a high-resolution grid is memory-hungry and becomes the bottleneck in complex scenes that need fine discretization to resolve sparse features.

***Hierarchical guiding.*** The integrand on boundary sample space is extremely sparse, with sharp features from narrow BSDF peaks, strongly peaked emitters, second-order visibility where silhouettes are themselves occluded, and plain discontinuities in the edge parameterization; the last two grow more pronounced as geometric complexity increases. Zhang et al. therefore replace the grid with a set of octrees, one per equal-sized interval of the $t$ axis. The critical difference from prior adaptive schemes is the construction order. Yan et al. (2022) [[17]](#ref-17) build kd-trees *top-down*, subdividing until a local smoothness criterion is met, which inherits the failure mode of adaptive quadrature: a criterion based on local evaluations will sometimes miss a sharp peak and stop early. Zhang et al. instead build *bottom-up*, starting from the projected samples, which already concentrate at exactly those sparse features, and subdividing each node until it reaches a maximum depth or holds at most one sample. The projection is thus used not to accumulate density but to cheaply construct a high-fidelity adaptive partition; the actual integrand value is then estimated by drawing a fixed number of uniform samples inside each leaf, which requires no further projections.

#### Projection

Supporting a new geometric representation requires two operations: a projection mapping a ray segment $\mathbf{x}_a \to \mathbf{x}_b$ onto a nearby segment $\mathbf{x}'_a \to \mathbf{x}'_b$ that is tangential at $\mathbf{x}'_b$, and a parameterization of the perimeter (where one exists) and of the interior (for curved geometry). Spheres are the trivial case and make a good implementation test, since being smooth and closed they need only a surface mapping. Meshes are more involved.

##### Triangle meshes

Two projection strategies are used, both relying only on local differential information.

**JUMP** is a Newton-style iteration on a local linear model. The neighbourhood of a surface position $\mathbf{p}$ is approximated by $\tilde{\mathbf{p}}(u, v) = \mathbf{p} + u\,\partial_u \mathbf{p} + v\,\partial_v \mathbf{p}$ with an interpolated normal $\tilde{\mathbf{N}}(u, v) = \mathbf{N} + u\,\partial_u \mathbf{N} + v\,\partial_v \mathbf{N}$. Holding the viewing direction fixed, the silhouette of this approximation is a *line* in $(u, v)$ parameter space, so the solution $(u', v')$ follows analytically. A perpendicular ray is then traced from the inferred silhouette point to find the next intersection, from which the procedure could be repeated.

**WALK** is a greedy search across the mesh. It visits the three neighbouring triangles, computes the angle between each of their normals and the viewing direction, and steps toward increasing angle until reaching a perpendicular ($90^\circ$) or back-facing triangle. Consistently walking to the neighbour with the largest angle, however, attracts too many projections onto a handful of mesh edges, so the two largest-angle neighbours are instead used as discrete probabilities and one is picked at random.

The two are complementary. JUMP is aggressive and can bypass plateaus and heavily tessellated regions in one step, but requires a ray trace. WALK takes smaller steps and robustly detects nearby silhouettes even on bumpy geometry where the extrapolated local model is deceptive, and needs no ray tracing at all, making individual steps much cheaper. The hybrid used in practice therefore front-loads WALK and reaches for JUMP only when it stalls:

```python
def find_silhouette(ray_origin, initial_triangle):
    # Walk for 30 steps
    current_triangle = initial_triangle
    for _ in range(30):
        current_triangle = WALK(ray_origin, current_triangle)
        if is_silhouette(current_triangle): return current_triangle

    # Jump once if no silhouette was found
    current_triangle = JUMP(ray_origin, current_triangle)
    if is_silhouette(current_triangle): return current_triangle

    # Followed by an additional 30 Walk steps
    for _ in range(30):
        current_triangle = WALK(ray_origin, current_triangle)
        if is_silhouette(current_triangle): return current_triangle

    return None
```

The whole procedure costs a single ray-tracing step. If it still fails to find a silhouette $\mathbf{x}'_b$, the tentative position is kept and paired with the tangential segment closest to the original direction, per the relaxation described above.

The local formulation of the boundary derivative is what makes the remaining two representations tractable at all, since both derive gradients from curved interiors rather than discrete edges.

{{< figure src="/images/diff-rendering/projective_sampling/smooth_geometry.svg" id="fig-projective-smooth" caption="**Smooth geometry.** The new local formulation of the boundary derivative enables differentiable rendering of smooth geometry, such as cylindrical fibers based on Bézier curves (left) and implicitly defined surfaces represented using a signed distance function (right). The latter case involves derivatives arising from the curved interior and potential normal discontinuities at voxel perimeters. (Image by Zhang et al. [[5]](#ref-5))" width="100%" >}}

##### Fiber curves

Fibers are modelled with a parametric base curve $\mathbf{C}(v)$ and radius $r(v)$, both cubic B-spline interpolants. Fixing $v$ gives a circular cross-section with centre $\mathbf{C}(v)$, radius $r(v)$, and normal $\mathbf{C}'(v)$; assigning an azimuth parameter $u$ to that circle yields a $C^1$-continuous surface $\mathbf{M}(u, v)$. Setting the curve endpoints aside (they can be capped with spheres), only the curved-interior half of the local boundary integral is needed.

Given a viewpoint $\mathbf{O}$ and a surface position $\mathbf{P} = \mathbf{M}(u_0, v_0)$, the projection holds $v_0$ fixed and solves for the $u$ that lands on a silhouette, $\langle \mathbf{M}(u, v_0) - \mathbf{O}, \mathbf{n}(u, v_0) \rangle = 0$. This expands into

$$
A \cos^2 u + B \cos u \sin u + C \cos u + D \sin u + E = 0,
$$

with $A, B, C, D, E$ analytically computable and independent of $u$. A constant fiber radius admits a closed-form solution; otherwise 20 bisection iterations are fast and robust enough.

##### Implicit functions

The final representation is a signed distance function stored as a grid-based trilinear interpolant, chosen for two reasons. Intersections are fast, since they can be found using a mesh proxy plus analytic solutions inside each voxel rather than sphere tracing; and the low-order representation keeps the mapping from $\mathbb{R}^2$ to the surface simple. (Note that the signed-distance property is never actually used, so much of this generalises to other implicit surfaces.)

The trilinear scheme has one clear cost: geometric normals jump across voxel boundaries, so *both* the interior and perimeter terms of the local boundary integral are live. Parameterizing them relies on two observations. For the interior, trilinear interpolation guarantees that a given $x, y$ coordinate inside a voxel has at most one root along $z$. For the perimeter, the surface's intersection with a voxel face is uniquely determined by the face index and a perpendicular coordinate, which flattens into a 1D mapping over all perimeter curves much like the mesh case. Together these give a per-voxel mapping that is globally discontinuous but locally well-behaved. Since the mapping depends on which dimension parameterizes the curve or surface, and becomes unstable when that dimension is close to perpendicular, the most numerically stable axis is assigned per voxel from the SDF gradient.

#### Limitations

The method's main drawbacks all stem from the central projection step: the conversion of interior to boundary samples only works well when there is sufficient surface area to collect samples, and when the projection itself is well-behaved. 

A thin shape such as a blade of grass, for instance, has a large ratio of boundary arclength to surface area and may never receive enough samples; this remains a fundamental limitation of the approach. Separately, a function that maps every interior point onto a single fixed silhouette location is technically a projection, but not a useful one. The authors answer this second concern by exhibiting high-quality projections for the representations above, with one gap worth noting: no projection operator was implemented for SDFs, so those results fall back on a uniformly initialised grid.

---

### Comparing the Four Boundary Estimators

All four methods estimate the same object, the boundary term of the Reynolds transport theorem. What separates them is how they locate it, and what they pay for doing so.

| Method | Boundary located by | Bias | Behaviour as geometry grows complex | Non-mesh geometry |
| --- | --- | --- | --- | --- |
| Edge sampling [[10]](#ref-10) | Explicit silhouette sampling (screen-space for primary; 6D BVH for secondary visibility) | Unbiased | Degrades; secondary visibility is the bottleneck | Mesh edges only |
| Reparameterization [[11]](#ref-11) | Not located; absorbed by local rotations | Biased, and not consistent at fixed kernel size | Degrades in dense, interleaved geometry (heuristic assumes simple per-pixel edge configurations) | Any, via auxiliary rays |
| Warped-area sampling [[8]](#ref-8) | Not located; absorbed by a valid warp field | Consistent, and unbiased with Russian roulette | Robust | Any, given a boundary test $\mathcal{B}$ |
| Projective sampling [[5]](#ref-5) | Primal samples projected onto silhouettes | Unbiased (if the guiding distribution covers the integrand's support) | Robust; weak for thin shapes with high perimeter-to-area ratio | Any, given a perimeter/interior parameterization (a projection operator is needed only for guiding) |

The trend across the four is a steady retreat from explicit geometric search: from enumerating silhouette edges, to never looking for them, to letting the primal sampler find them as a side effect.

## Physics-Based Differentiable Rendering Theory

Everything so far has concerned a single integral and its moving boundary. Rendering, however, is a *recursive* integral, and gradients must propagate through every bounce, not just the one being differentiated. We now differentiate the rendering equation itself to obtain that recursion in closed form. The result, the differential rendering equation, is what the efficient reverse-mode algorithms of the next section actually solve; the boundary estimators above supply one of its source terms.

### Differentiable Rendering of Surfaces

Physically-based rendering of surfaces has been a central topic in computer graphics for decades and is governed by the well-known *rendering equation* (RE). The RE is an integral equation stating that the (steady-state) outgoing radiance $L_o$ at any surface point $\mathbf{x}$ with direction $\boldsymbol{\omega}_o$ is given by:

$$
\begin{equation}
L_o(\mathbf{x}, \boldsymbol{\omega}_o) = L_e(\mathbf{x}, \boldsymbol{\omega}_o) + \int_{\mathbb{S}^2}  L_i(\mathbf{x}, \boldsymbol{\omega}_i) \; f_s(\mathbf{x}, \boldsymbol{\omega}_i, \boldsymbol{\omega}_o) \;\operatorname{d} \sigma (\boldsymbol{\omega}_i) \label{eq:rendering-equation}
\end{equation}
$$

where $L_i$ is the incident radiance, $\mathrm{d}\sigma$ is the solid-angle measure, and $f_s$ denotes the BSDF multiplied by the cosine factor $|\mathbf{n}\cdot\boldsymbol{\omega}_i|$. We use a BSDF rather than a reflection-only BRDF because general scenes can include both reflection and transmission, for example at refractive interfaces. Light directions are written as bold unit vectors (e.g., $\boldsymbol{\omega}_i, \boldsymbol{\omega}_o$).

The RE has no analytical solution in general, and numerous numerical methods have been developed. Some of the widely adopted examples include unbiased methods like unidirectional and bidirectional path tracing, as well as biased ones such as photon mapping and lightcuts.


#### Direct Illumination
Before differentiating the full RE $\eqref{eq:rendering-equation}$, we will first consider the case of direct illumination as a warm-up. Specifically, the radiance $L_r$ resulting from exactly one reflection at a surface point $\mathbf{x}$ with direction $\boldsymbol{\omega}_o$ equals

$$
\begin{equation}
L_r(\mathbf{x}, \boldsymbol{\omega}_o) = \int_{\mathbb{S}^2}  L_e(\mathbf{y}, -\boldsymbol{\omega}_i) \; f_s(\mathbf{x}, \boldsymbol{\omega}_i, \boldsymbol{\omega}_o) \; \operatorname{d} \sigma (\boldsymbol{\omega}_i) \label{eq:direct-illumination}
\end{equation}
$$

where $\mathbf{y}$ represents the closest intersection of a light ray originating at $\mathbf{x}$ with direction $\boldsymbol{\omega}_i$, i.e., $\mathbf{y} = \operatorname{rayTrace}(\mathbf{x}, \boldsymbol{\omega}_i)$. Unlike RE $\eqref{eq:rendering-equation}$, which takes the form of an integral equation, Eq. $\eqref{eq:direct-illumination}$ is a simple spherical integral as its right-hand side involves only known quantities.

We now consider the problem of calculating the derivative of $L_r(\mathbf{x}, \boldsymbol{\omega}_o)$ with respect to the scene parameter vector $\boldsymbol{\pi}$. Given $\mathbf{x}$ and $\boldsymbol{\omega}_o$, let $f_{direct}(\boldsymbol{\omega}_i; \mathbf{x}, \boldsymbol{\omega}_o) := L_e(\mathbf{y}, -\boldsymbol{\omega}_i) \; f_s(\mathbf{x}, \boldsymbol{\omega}_i, \boldsymbol{\omega}_o)$. It holds that

$$
\partial_{\boldsymbol{\pi}} L_r(\mathbf{x}, \boldsymbol{\omega}_o) = \partial_{\boldsymbol{\pi}} \left( \int_{\mathbb{S}^2} f_{direct}(\boldsymbol{\omega}_i; \mathbf{x}, \boldsymbol{\omega}_o) \operatorname{d} \sigma (\boldsymbol{\omega}_i) \right) 
$$

By applying Reynolds transport theorem $\eqref{eq:reynolds-transport-theorem}$, we obtain:


$$\begin{equation} \begin{split} \partial_{\boldsymbol{\pi}} L_r(\mathbf{x}, \boldsymbol{\omega}_o) &= \underbrace{{\color{#0f85a5}\int_{\mathbb{S}^2} \partial_{\boldsymbol{\pi}} f_{direct}(\boldsymbol{\omega}_i; \mathbf{x}, \boldsymbol{\omega}_o) \operatorname{d} \sigma (\boldsymbol{\omega}_i)}}_{\text{Interior derivative}} \\ &\quad + \underbrace{{\color{#e69138}\oint_{\Delta \mathbb{S}^2} \Delta f_{direct}(\boldsymbol{\omega}_i; \mathbf{x}, \boldsymbol{\omega}_o) \langle \partial_{\boldsymbol{\pi}} \boldsymbol{\omega}_i, \mathbf{n}^{\perp}(\boldsymbol{\omega}_i) \rangle \operatorname{d}\ell(\boldsymbol{\omega}_i)}}_{\text{Boundary derivative}} \end{split} \label{eq:direct-illumination-derivative-reynolds} \end{equation}$$

where $\mathrm{d}\ell$ is the curve-length measure. This is exactly the RTT split from before, specialized to a spherical integral: the *interior* term integrates over the ($\boldsymbol{\pi}$-independent) sphere $\mathbb{S}^2$, and the *boundary* term picks up the jump of $f_{\text{direct}}$ across the 1D discontinuity curves $\Delta \mathbb{S}^2$, the silhouette-induced jumps in $L_e$, as they move with $\boldsymbol{\pi}$. For any $\boldsymbol{\omega}_i \in \mathbb{S}^2$, $\mathbf{n}^{\perp}(\boldsymbol{\omega}_i)$ is, as before, the tangent-space vector at $\boldsymbol{\omega}_i$ perpendicular to the discontinuity curve.

{{< figure src="/images/diff-rendering/normals.svg" id="fig-rte-normals" caption="The normal directions of arcs and circles (that are respectively the projections of line segments and spheres) as spherical curves. (Image by Zhang et al. [[14]](#ref-14))" width="100%" >}}

Assuming the (cosine-weighted) BSDF $f_s(\mathbf{x}, \boldsymbol{\omega}_i, \boldsymbol{\omega}_o)$ to be continuous with respect to $\boldsymbol{\omega}_i$, which is usually the case except for perfectly specular BSDFs, the discontinuities of the integrand $f_{direct}$ fully emerge from those of incident emission $L_e(\mathbf{y}, -\boldsymbol{\omega}_i)$, which is generally discontinuous due to occlusions. Therefore,

$$\Delta f_{direct} (\boldsymbol{\omega}_i; \mathbf{x}, \boldsymbol{\omega}_o) = f_s (\mathbf{x}, \boldsymbol{\omega}_i, \boldsymbol{\omega}_o) \; \Delta L_e (\mathbf{y}, -\boldsymbol{\omega}_i).$$

#### Differential Rendering Equation

Based on the analysis above, we now differentiate the full rendering equation (RE) $\eqref{eq:rendering-equation}$ using the Reynolds transport theorem ($\eqref{eq:reynolds-transport-theorem}$). This yields another integral equation, which we call the *differential rendering equation*.

We begin by applying the derivative operator $\partial_{\boldsymbol{\pi}}$ to both sides of the standard rendering equation:

$$
\partial_{\boldsymbol{\pi}} L_o(\mathbf{x}, \boldsymbol{\omega}_o) = \partial_{\boldsymbol{\pi}} L_e(\mathbf{x}, \boldsymbol{\omega}_o) + \partial_{\boldsymbol{\pi}} \int_{\mathbb{S}^2}  L_i(\mathbf{x}, \boldsymbol{\omega}_i) \; f_s(\mathbf{x}, \boldsymbol{\omega}_i, \boldsymbol{\omega}_o) \; \mathrm{d}\sigma(\boldsymbol{\omega}_i)
$$

Since the scene geometry may move as the parameter $\boldsymbol{\pi}$ changes, the integration domain inherently contains moving boundaries (i.e., silhouettes). Applying the Reynolds Transport Theorem ($\eqref{eq:reynolds-transport-theorem}$) splits the derivative of this integral into an interior and a boundary component:

$$
\begin{aligned}
\partial_{\boldsymbol{\pi}} L_o(\mathbf{x}, \boldsymbol{\omega}_o) = \partial_{\boldsymbol{\pi}} L_e(\mathbf{x}, \boldsymbol{\omega}_o) &+ \underbrace{{\color{#0f85a5}\int_{\mathbb{S}^2} \partial_{\boldsymbol{\pi}} \Big( L_i(\mathbf{x}, \boldsymbol{\omega}_i) f_s(\mathbf{x}, \boldsymbol{\omega}_i, \boldsymbol{\omega}_o) \Big) \mathrm{d}\sigma(\boldsymbol{\omega}_i)}}_{\text{Interior derivative}} \\
&+ \underbrace{{\color{#e69138}\oint_{\Delta \mathbb{S}^2} f_s(\mathbf{x}, \boldsymbol{\omega}_i, \boldsymbol{\omega}_o) \Delta L_i(\mathbf{x}, \boldsymbol{\omega}_i) \langle \mathbf{n}_\perp, \partial_{\boldsymbol{\pi}} \boldsymbol{\omega}_i \rangle \mathrm{d}\ell(\boldsymbol{\omega}_i)}}_{\text{Boundary derivative}}
\end{aligned}
$$

> **Note on the boundary term:** Notice that we wrote the jump of the integrand as $f_s \Delta L_i$ rather than $\Delta(L_i f_s)$. This assumes that the cosine-weighted BSDF $f_s$ evaluates smoothly and continuously with respect to the incoming direction $\boldsymbol{\omega}_i$. For typical materials such as diffuse and rough microfacet models, this holds: the discontinuity is caused by the incoming radiance $L_i$ abruptly jumping when an integration ray sweeps past a silhouette edge or shadow boundary. The notable exception is perfectly specular materials, whose BSDFs are Dirac delta functions; handling those requires a different mathematical approach, such as attached sampling.

Inside the interior integral, we expand the derivative of the product $\partial_{\boldsymbol{\pi}} (L_i f_s)$ using the standard product rule:

$$
{\color{#0f85a5} \partial_{\boldsymbol{\pi}}(L_i f_s) = (\partial_{\boldsymbol{\pi}} L_i) f_s + L_i (\partial_{\boldsymbol{\pi}} f_s) }
$$

Substituting this expansion back into the equation allows us to regroup the terms into two distinct transport components. We collect the terms acting as "sources" of differential radiance into one group, and the term representing scattered differential radiance into another:

$$
\begin{equation}
\begin{aligned}
\partial_{\boldsymbol{\pi}} L_o(\mathbf{x}, \boldsymbol{\omega}_o) &= \underbrace{ \partial_{\boldsymbol{\pi}} L_e + {\color{#0f85a5}\int_{\mathbb{S}^2} L_i (\partial_{\boldsymbol{\pi}} f_s) \mathrm{d}\sigma} + {\color{#e69138}\oint_{\Delta \mathbb{S}^2} f_s \Delta L_i \langle \mathbf{n}_\perp, \partial_{\boldsymbol{\pi}} \boldsymbol{\omega}_i \rangle \mathrm{d}\ell} }_{\textbf{Differential Emission } (Q(\mathbf{x}, \boldsymbol{\omega}_o))} \\
&\quad + \underbrace{ {\color{#0f85a5}\int_{\mathbb{S}^2} (\partial_{\boldsymbol{\pi}} L_i) f_s \mathrm{d}\sigma} }_{\textbf{Differential Scattering}}
\end{aligned}
\label{eq:diff-rendering-equation}
\end{equation}
$$

This final equation shares the exact same structure as the original rendering equation. Instead of standard light emission and scattering, it describes the emission and scattering of *differential radiance* (gradients).

The **differential emission** term $Q(\mathbf{x}, \boldsymbol{\omega}_o)$ acts as the source of gradients. It evaluates to a non-zero value at any point where the primary emission changes ($\partial_{\boldsymbol{\pi}} L_e$), the material scattering properties change ($\partial_{\boldsymbol{\pi}} f_s$), or a silhouette edge moves to uncover a different object ($f_s \Delta L_i$). During Monte Carlo integration, we compute this local change $Q$ at every path vertex and add it to the running gradient estimate.

The **differential scattering** term $\int (\partial_{\boldsymbol{\pi}} L_i) f_s \mathrm{d}\sigma$ handles the propagation of these gradients. Here, $\partial_{\boldsymbol{\pi}} L_i$ represents the derivative of the incident radiance arriving from the previous bounce. Just like standard radiance, this incoming differential radiance is multiplied by the material's BSDF ($f_s$) and scattered towards the camera.

Consequently, when a Monte Carlo path tracer simulates this process, it unrolls the recursion identical to forward rendering. For a path traced outward from the camera through vertices $\text{Camera} \to x_1 \to x_2 \to x_3$, the total gradient expands mathematically via the chain rule as:

$$
\partial_{\boldsymbol{\pi}} L_o \approx Q(x_1) + Q(x_2) f_s(x_1) + Q(x_3) f_s(x_2) f_s(x_1)
$$

In practice, this means we trace a standard light path and, at each bounce, compute the local differential emission $Q$, add it (weighted by the current path throughput) to the accumulated gradient, and multiply the throughput (not the accumulated gradient) by $f_s/p$ as the path continues.

The differential rendering equation tells us *what* to compute; it says nothing about doing so efficiently. Evaluating this expansion naively, i.e., recording every bounce of every traced path onto an autodiff tape and replaying it backward, runs into the storage problem of reverse-mode AD discussed [earlier](#reverse-mode-differentiation): the tape must hold every intermediate value, and checkpointing alone does not fix this for rendering. For a light path of length $D$, that tape costs $\mathcal{O}(D)$ memory, and with millions of paths per frame it becomes the bottleneck long before the renderer does.

## Efficient Reverse-Mode Differentiable Rendering

This section evaluates the differential rendering equation derived above, just without paying for the tape. Radiative Backpropagation and Path Replay Backpropagation both reformulate the backward pass as a second, physically-grounded transport simulation, so reverse-mode gradients can be computed with the same $\mathcal{O}(1)$-memory, constant-memory character as forward rendering.

---

### Radiative Backpropagation (Nimier-David et al., 2020)

Nimier-David et al. [[7]](#ref-7) introduce **Radiative Backpropagation (RB)**. It begins from the same differential rendering equation derived above, but reorganizes reverse-mode differentiation as a second physical transport simulation. The objective is not a Jacobian image for one parameter. It is the vector-Jacobian product required by optimization: the derivative of one scalar objective with respect to all active scene parameters.

#### The Three Stages

Write the ordinary renderer as $\mathbf y=f(\boldsymbol{\pi})$ and the scalar objective as $g(\mathbf y)$. Radiative backpropagation separates one optimization iteration into:

1. an ordinary, non-differentiable render $\mathbf y=f(\boldsymbol{\pi})$;
2. differentiation of the comparatively small image-space objective, producing the **adjoint rendering**

$$
\delta\mathbf y=J_g(\mathbf y)^T;
$$

3. a radiative-backpropagation simulation estimating

$$
\delta\boldsymbol{\pi}=J_f(\boldsymbol{\pi})^T\delta\mathbf y.
$$

$\delta\mathbf y$ says how each rendered pixel should change to reduce the objective. The sensor emits this quantity into the scene as **adjoint radiance**. Scattering transports it to emitters, materials, and media whose local derivatives contribute to $\delta\boldsymbol{\pi}$.

In pseudocode:

```python
def grad(x):
    # 1. Ordinary rendering (no AD)
    y = f(x)
    # 2. Differentiate objective at y (manually or w/ AD)
    δ_y = J_gᵀ(y)
    # 3. Estimate δ_x = J_fᵀ δ_y using radiative backpropagation
    return radiative_backprop(x, δ_y)
```

{{< figure src="/images/diff-rendering/radiative_backpropagation/overview.svg" id="fig-rbp-overview" caption="Overview of Radiative Backpropagation: Differentiation separates into (1) a fast primal rendering step, (2) objective differentiation yielding adjoint rendering $\delta_\mathbf{y}$, and (3) an adjoint light transport simulation emitting $\delta_\mathbf{y}$ from the sensor to accumulate parameter gradients $\delta_\boldsymbol{\pi}$. (Image by Nimier-David et al. [[7]](#ref-7))" width="100%" >}}

#### Adjoint Radiance and Operator Formulation

We begin directly from the differential rendering equation $\eqref{eq:diff-rendering-equation}$ derived above:

$$
\begin{aligned}
\partial_{\boldsymbol{\pi}} L_o(\mathbf{x}, \boldsymbol{\omega}_o) &= \underbrace{ \partial_{\boldsymbol{\pi}} L_e + \int_{\mathbb{S}^2} L_i (\partial_{\boldsymbol{\pi}} f_s) \mathrm{d}\sigma + \oint_{\Delta \mathbb{S}^2} f_s \Delta L_i \langle \mathbf{n}_\perp, \partial_{\boldsymbol{\pi}} \boldsymbol{\omega}_i \rangle \mathrm{d}\ell }_{\textbf{Differential Emission } (Q(\mathbf{x}, \boldsymbol{\omega}_o))} \\[0.8em]
&\quad + \underbrace{ \int_{\mathbb{S}^2} (\partial_{\boldsymbol{\pi}} L_i) f_s \mathrm{d}\sigma }_{\textbf{Differential Scattering}}
\end{aligned}
$$

Expanding the integrand terms explicitly yields:

$$
\begin{aligned}
\partial_{\boldsymbol{\pi}} L_o(\mathbf{x}, \boldsymbol{\omega}_o) &= \underbrace{\partial_{\boldsymbol{\pi}} L_e(\mathbf{x}, \boldsymbol{\omega}_o)}_{\text{Direct Emission}} \\[0.8em]
&\quad + \int_{\mathbb{S}^2} \left[ \underbrace{(\partial_{\boldsymbol{\pi}} L_i) f_s}_{\text{Diff. Scattering}} + \underbrace{L_i (\partial_{\boldsymbol{\pi}} f_s)}_{\text{Material Emission}} \right] \mathrm{d}\sigma \\[0.8em]
&\quad + \underbrace{\oint_{\Delta \mathbb{S}^2} f_s \Delta L_i \langle \mathbf{n}_\perp, \partial_{\boldsymbol{\pi}} \boldsymbol{\omega}_i \rangle \mathrm{d}\ell}_{\text{Boundary Integral}}
\end{aligned}
$$


> **Note on Static Visibility Boundaries:** Nimier-David et al. [[7]](#ref-7) never actually write down the boundary term above, the general, boundary-aware equation is the full framework of Zhang et al. [[14]](#ref-14) (published shortly before RB, which explicitly adopts a subset of it and refers to Zhang et al. for the complete set of terms), not something the RB paper derives and then discards. The RB paper's implementation targets shading and emission parameters and does not support visibility-related gradients, so for them <b>the Boundary Integral is simply absent</b>, leaving Direct Emission, Diff. Scattering, and Material Emission. The paper is explicit that this is a limitation of its prototype rather than something it resolves: visibility-related gradients are left to future work, pointing at Li et al. [[10]](#ref-10) and Loubet et al. [[11]](#ref-11) as compatible options (Section 3.6 of the paper).

Grouping the non-scattering gradient source terms into the **Differential Emission** term $Q(\mathbf{x}, \boldsymbol{\omega}_o)$:

$$
Q(\mathbf{x}, \boldsymbol{\omega}_o) = \underbrace{\partial_{\boldsymbol{\pi}} L_e}_{\text{Direct Emission}} + \underbrace{\int_{\mathbb{S}^2} L_i (\partial_{\boldsymbol{\pi}} f_s) \mathrm{d}\sigma}_{\text{Material Emission}} + \underbrace{\oint_{\Delta \mathbb{S}^2} f_s \Delta L_i \langle \mathbf{n}_\perp, \partial_{\boldsymbol{\pi}} \boldsymbol{\omega}_i \rangle \mathrm{d}\ell}_{\text{Boundary Integral (if geometry moves)}}
$$

the differential transport equation simplifies to:

$$
\partial_{\boldsymbol{\pi}} L_o(\mathbf{x}, \boldsymbol{\omega}_o) = Q(\mathbf{x}, \boldsymbol{\omega}_o) + \int_{\mathbb{S}^2} (\partial_{\boldsymbol{\pi}} L_i) f_s \,\mathrm{d}\sigma .
$$

This equation expresses an energy balance for differential radiance: $Q$ acts as a **source** of differential emission wherever a scene parameter directly alters emission or reflectance, while the integral describes how incident differential radiance undergoes standard physical **scattering**. Radiative backpropagation leverages this structure by evaluating gradients through an adjoint transport simulation governed by the same linear transport operators as primal rendering, with $L_e$ replaced by $Q$.

To make that reuse precise and to set up reverse-mode propagation, the paper packages the two remaining physical processes (scattering at a surface, and propagating along a ray to the next one) into two linear operators. Using Nimier-David et al.'s own notation [[7]](#ref-7) (Section 3.4):

1. **Scattering operator $\mathcal{K}$.** Takes an incident directional field $h$ and scatters it through the BSDF, exactly the way the ordinary scattering equation treats $L_i$:
   $$
   (\mathcal{K} h)(\mathbf{x}, \boldsymbol{\omega}_o) = \int_{\mathbb{S}^2} h(\mathbf{x}, \boldsymbol{\omega}_i) \, f_s(\mathbf{x}, \boldsymbol{\omega}_i, \boldsymbol{\omega}_o) \,\mathrm{d}\sigma(\boldsymbol{\omega}_i).
   $$

2. **Propagation operator $\mathcal{G}$.** This is the paper's own name for it; you'll also see it called a *ray transport operator*, since all it does is walk backward along a ray to the next surface. It turns outgoing radiance at the point you hit into incident radiance at the point you came from:
   $$
   (\mathcal{G} h)(\mathbf{x}, \boldsymbol{\omega}_i) = h(r(\mathbf{x}, \boldsymbol{\omega}_i), -\boldsymbol{\omega}_i), \qquad\text{so that}\qquad \partial_{\boldsymbol{\pi}} L_i = \mathcal{G}\, \partial_{\boldsymbol{\pi}} L_o.
   $$

Because differential radiance scatters and propagates exactly like ordinary radiance, $\mathcal{K}$ and $\mathcal{G}$ are the very same operators Veach used to analyze primal light transport (nothing new had to be invented here, which is precisely the point). Substituting $\partial_{\boldsymbol{\pi}} L_i = \mathcal{G}\partial_{\boldsymbol{\pi}} L_o$ into the scattering term folds the whole differential rendering equation into one compact line:

$$
\partial_{\boldsymbol{\pi}} L_o = Q + \mathcal{K}\mathcal{G}\,\partial_{\boldsymbol{\pi}} L_o \;\;\Longrightarrow\;\; \partial_{\boldsymbol{\pi}} L_o = \underbrace{(\mathcal{I} - \mathcal{K}\mathcal{G})^{-1}}_{\mathcal{S}} Q = \mathcal{S} Q,
$$

where $\mathcal{S} = \sum_{k=0}^\infty (\mathcal{K}\mathcal{G})^k$ sums over paths of every length, the operator equivalent of "trace a one-bounce path, then a two-bounce path, then a three-bounce path, and so on."

If $A_e$ is the emitted **adjoint radiance** obtained by back-projecting the loss gradient $\delta\mathbf{y} = \mathbf{J}_g^T(\mathbf{y})$ from the sensor into the scene, the vector-Jacobian product we actually want is the ray-space inner product

$$
\mathbf{J}_f^T \delta\mathbf{y} = \langle A_e, \mathcal{G}\mathcal{S} Q \rangle .
$$

For reciprocal, energy-conserving BSDFs, Veach [[18]](#ref-18) established that the propagation operator $\mathcal{G}$, the scattering operator $\mathcal{K}$, and the *composite* transport operator $\mathcal{G}\mathcal{S}$ are self-adjoint under the ray-space measure: $\mathcal{G}^\ast = \mathcal{G}$, $\mathcal{K}^\ast = \mathcal{K}$, and $(\mathcal{G}\mathcal{S})^\ast = \mathcal{G}\mathcal{S}$. Note that $\mathcal{S}$ alone is not generally self-adjoint because $\mathcal{K}$ and $\mathcal{G}$ do not commute ($\mathcal{S}^\ast = (\mathcal{I}-\mathcal{K}\mathcal{G})^{-\ast} = (\mathcal{I}-\mathcal{G}\mathcal{K})^{-1} \ne \mathcal{S}$). However, the composite operator expands as $\mathcal{G}\mathcal{S} = \sum_k (\mathcal{G}\mathcal{K})^k \mathcal{G}$, which inherits self-adjointness directly from the individual symmetry of $\mathcal{G}$ and $\mathcal{K}$.

Using the self-adjointness of $\mathcal{G}\mathcal{S}$, the inner product shifts from forward differential emission to backward adjoint transport:

$$
\mathbf{J}_f^T \delta\mathbf{y} = \langle A_e, \mathcal{G}\mathcal{S} Q \rangle = \langle \mathcal{G}\mathcal{S} A_e, Q \rangle = \langle A, Q \rangle, \qquad A := \mathcal{G}\mathcal{S} A_e.
$$

Here $A$ is the **incident adjoint radiance field**. This identity establishes the central computational advantage of the adjoint formulation: rather than propagating high-dimensional differential emission $Q$ forward through the scene for every parameter, a single scalar adjoint field $A_e$ is propagated backward from the sensor, and the parameter gradient $\delta\boldsymbol{\pi}$ is accumulated locally as an inner product $\langle A, Q \rangle$ at active surface interactions.

The corresponding incident and outgoing adjoint radiance satisfy the same recursive balance as ordinary light:

$$
A_i=\mathcal G A_o,
\qquad
A_o=A_e+\mathcal K A_i.
$$

The paper obtains $A_e$ directly from the adjoint image: if $W_k(\mathbf{x},\boldsymbol{\omega}_o)$ is pixel $k$'s sensor importance and $\delta y_k$ is that pixel's objective derivative,

$$
A_e(\mathbf{x},\boldsymbol{\omega}_o)
=\sum_k \delta y_k \, W_k(\mathbf{x},\boldsymbol{\omega}_o),
$$

turning the discrete sum over pixel derivatives into the ray-space inner product $\langle A_e,\partial_{\boldsymbol{\pi}}L_i\rangle$. For a pinhole camera, $A_e$ can be pictured as a textured "spotlight" that projects the adjoint image back into the scene from the camera.

> **Summary of Operator Roles:** $\mathcal{K}$ represents local BSDF scattering, $\mathcal{G}$ performs ray propagation to the next surface, $\mathcal{S} = (\mathcal{I}-\mathcal{K}\mathcal{G})^{-1}$ computes the infinite path-length Neumann series, and $Q$ evaluates local parameter derivatives of emission and reflectance. Radiative backpropagation executes adjoint transport backward from the sensor ($A_i = \mathcal{G}A_o$, $A_o = A_e + \mathcal{K}A_i$), accumulating $\langle A, Q\rangle$ into $\delta\boldsymbol{\pi}$ at differentiable surface hits.

#### Sampling the Adjoint Transport Problem

These equations can be sampled by an ordinary path-tracing random walk launched from the sensor. At a surface hit, the algorithm:

- backpropagates the current adjoint weight through $L_e$ into active emitter parameters;
- samples a BSDF direction $\boldsymbol{\omega}_i$;
- backpropagates the weight $A_i L_i/p(\boldsymbol{\omega}_i)$ through the sampled BSDF value into active material parameters; and
- continues the adjoint path with throughput $f_s/p$.

The local reverse-mode operation is sparse. A texture lookup, for example, contributes only to nearby texels rather than constructing a dense derivative with respect to every scene parameter.

```python
def radiative_backprop(π, δ_y):
    # Initialize parameter gradient(s) to zero
    δ_π = 0
    for _ in range(num_samples):
        # Importance sample a ray from the sensor
        x, ω_o, weight = sensor.sample_ray()
        # Evaluate the adjoint emitted radiance
        weight *= A_e(δ_y, x, ω_o) / num_samples
        # Propagate adjoint radiance into the scene
        δ_π += radiative_backprop_sample(π, x, ω_o, weight)
    # Finished, return gradients
    return δ_π


def radiative_backprop_sample(π, x, ω_o, weight):
    # Find an intersection with the scene geometry
    y = r(x, ω_o)
    # Backpropagate to parameters of emitter, if any
    δ_π = adjoint([[ L_e(y, -ω_o) ]], weight)
    # Sample a ray from the BSDF
    ω_i, bsdf_value, bsdf_pdf = sample_f_s(y, -ω_o, ·)
    # Backpropagate to parameters of BSDF, if any
    δ_π += adjoint([[ f_s(y, -ω_o, ω_i) ]], weight * L_i(y, ω_i) / bsdf_pdf)
    # Recurse
    return δ_π + radiative_backprop_sample(π, y, ω_i, weight * bsdf_value / bsdf_pdf)
```

<blockquote style="margin: 1.5rem 0; padding: 0.8rem 1.2rem; border-left: 4px solid var(--site-link-color, #1565c0); background: var(--site-blockquote-bg, #f4f6fb); border-radius: 8px;">
<details>
<summary style="cursor: pointer; font-weight: 600;">Code: Radiative Backpropagation (RB) PyTorch Implementation</summary>
<div style="margin-top: 1rem;">

```python
import torch
from scene import Scene
from camera import Camera
from ray import Ray


def _flip_normal(n, d):
    """Flip shading normal to face against the ray direction."""
    return torch.where((n * d).sum(-1, keepdim=True) > 0, -n, n)


def L_i(scene: Scene, x, wi, max_depth):
    """Estimate incoming radiance without building an autograd graph."""
    with torch.no_grad():
        L = torch.zeros_like(x)
        throughput = torch.ones_like(x)
        ray = Ray(x, wi)
        for _ in range(max_depth):
            si = scene.intersect(ray)
            valid = si.is_valid()
            n = _flip_normal(si.n, ray.dirs)

            L += torch.where(valid, throughput * si.emission, 0.0)
            wi, bsdf_value, bsdf_pdf = si.bsdf.sample(-ray.dirs, n)
            throughput = torch.where(valid, throughput * bsdf_value / bsdf_pdf, 0.0)
            ray = Ray(si.p + n * 1e-3, wi)
        return L


class RBPathTracer:
    """Radiative Backpropagation (Nimier-David et al. 2020)."""

    def __init__(self, max_depth=5, num_samples=128):
        self.max_depth = max_depth
        self.num_samples = num_samples

    def sample_path(self, scene: Scene, camera: Camera, seed: int = 42):
        """Primal render, independent of the adjoint pass."""
        torch.manual_seed(seed)
        accum = torch.zeros_like(camera.origins)

        for _ in range(self.num_samples):
            rays = camera.sample()
            accum += L_i(scene, rays.origins, rays.dirs, self.max_depth)

        return accum / self.num_samples

    def radiative_backprop_sample(self, scene: Scene, x, wo, weight):
        """radiative_backprop_sample(π, x, ω_o, weight), unrolled over max_depth bounces."""
        weight = weight.detach()
        ray = Ray(x, wo)

        for depth in range(self.max_depth):
            si = scene.intersect(ray)
            valid = si.is_valid()
            n = _flip_normal(si.n, ray.dirs)

            Le = torch.where(valid, si.emission, torch.zeros_like(si.emission))
            if Le.requires_grad:
                (Le * weight).sum().backward()

            if depth + 1 == self.max_depth:
                break

            wo = -ray.dirs.detach()
            wi, bsdf_value, bsdf_pdf = si.bsdf.sample(wo, n.detach())
            f_s = si.bsdf.eval(wo, n, wi.detach())
            y = si.p.detach() + n.detach() * 1e-3
            Li = L_i(scene, y, wi.detach(), self.max_depth - depth - 1)

            adjoint = torch.where(valid, weight * Li / bsdf_pdf.detach(), 0.0)
            if f_s.requires_grad:
                (f_s * adjoint.detach()).sum().backward()

            with torch.no_grad():
                weight = torch.where(valid, weight * bsdf_value / bsdf_pdf, 0.0)
                ray = Ray(si.p + n * 1e-3, wi)

    def radiative_backprop(self, scene: Scene, camera: Camera, dL):
        """radiative_backprop(π, δ_y): seed each sensor ray with weight = δ_y / num_samples."""
        for _ in range(self.num_samples):
            rays = camera.sample()
            weight = dL / self.num_samples
            self.radiative_backprop_sample(scene, rays.origins, rays.dirs, weight)
```
</div>
</details>
</blockquote>

The paper does not claim that camera-path sampling is the only estimator. It points out that $Q$ may have large components at specific differentiable objects, suggesting connection strategies analogous to next-event estimation. If many of those connections are occluded, scattering them before connection leads to a family of bidirectional strategies. Casting reverse differentiation as transport is useful precisely because ordinary rendering tools such as importance sampling, next-event estimation, and bidirectional connection strategies become available.

#### Assumptions and Loose Ends

The derivation and prototype make several explicit assumptions:

- **Static Sensor Importance:** Sensor importance $W_k$ is treated as static. A differentiable camera would contribute an additional local derivative term.
- **Self-Adjoint Operators:** Surface operators are self-adjoint under reciprocal, energy-conserving BSDFs and the ray-space measure. Nonreciprocal transport (e.g. non-symmetric BSDFs such as refraction without the $\eta^2$ correction, or shading normals) would require true adjoint operators rather than reusing primal ones.
- **Volumetric Extension:** The same adjoint construction extends directly to participating media by replacing surface transport operators with their volumetric counterparts (RB paper, Appendix A.1).
- **Visibility Derivatives (Edge Sampling vs. Reparameterization):** 
  - **Edge Sampling (Li et al., 2018) [[10]](#ref-10):** Explicitly samples silhouette edges, which requires modifying the theoretical formulation to add extra 1D boundary integral terms to the differential emission source $Q$.
  - **Reparameterization / Change of Variables (Loubet et al., 2019) [[11]](#ref-11):** Performs a parameter-dependent coordinate warp so that discontinuities remain static under scene perturbations ($\partial_{\boldsymbol{\pi}}\boldsymbol{\omega}_i = \mathbf{0}$). This allows RB to compute visibility-aware gradients **without changing any of the adjoint derivations**.

At an intersection $\mathbf{y} = r(\mathbf{x}, \boldsymbol{\omega}_o)$, an adjoint path contributes two local VJPs corresponding to the terms of $Q$:

$$
\delta\boldsymbol{\pi}
\mathrel{+}=J_{L_e(\mathbf{y},-\boldsymbol{\omega}_o)}^T A_i
$$

and, for $\boldsymbol{\omega}_i \sim p(\boldsymbol{\omega}_i)$,

$$
\delta\boldsymbol{\pi}
\mathrel{+}=J_{f_s(\mathbf{y},-\boldsymbol{\omega}_o,\boldsymbol{\omega}_i)}^T
\left(A_i\frac{L_i(\mathbf{y},\boldsymbol{\omega}_i)}{p(\boldsymbol{\omega}_i)}
\right).
$$

The path then continues with adjoint throughput multiplied by $f_s/p$. This is the Monte Carlo realization of $\langle\mathcal G\mathcal S A_e,Q\rangle$, not a reversal of stored primal vertices.

##### Primal Radiance Dependence and Acceleration
A key practical bottleneck is that the differential emission term $Q$ depends on the unknown **primal incident radiance $L_i$**. Evaluating $Q$ at every differentiable interaction requires launching a recursive primal path-tracing query. Along a path of depth $D$ with differentiable surfaces at each bounce, these suffix queries have lengths $D-1, D-2, \ldots, 1$, leading to quadratic time complexity $\mathcal{O}(D^2)$ (a bottleneck also reported by **Zhang et al. (2019)** [[14]](#ref-14) for forward AD). Non-differentiated interactions do not trigger this extra work.

To mitigate this quadratic overhead in long light paths, one can precompute an approximate spatio-directional data structure during the primal phase (such as a **Path Guiding tree** [Müller et al., 2017] [[15]](#ref-15)) to perform cheap interpolant queries of $L_i$, whose cost is independent of path depth, during adjoint backpropagation.

Thus, RB solves the reverse-mode storage and transport problem; it is not by itself a solution to moving visibility discontinuities unless paired with reparameterization or boundary sampling.

{{< figure src="/images/diff-rendering/radiative_backpropagation/algorithm.png" id="fig-rbp-algorithm" caption="Illustration of the quadratic **$\mathcal{O}(D^2)$** complexity in Radiative Backpropagation. An adjoint path launched from the camera (**black rays**) evaluates local parameter derivatives ($\frac{\partial f_s}{\partial \boldsymbol{\pi}}$, $\frac{\partial L_e}{\partial \boldsymbol{\pi}}$) at each differentiable surface hit (**red dots**). To estimate the unknown primal incident radiance $L_i$ in $Q$, a recursive primal path-tracing query (**gray rays**) is launched at every bounce. (Image by Vicini et al. [[13]](#ref-13))" width="100%" >}}

#### Biased Variants

The paper studies two faster approximations:

- **Biased I:** replace $L_i$ in $Q$ by $1$. This removes recursive radiance queries and reduces time to $O(D)$, but changes the gradient.
- **Biased II:** pipeline optimization by using the previous iteration's adjoint rendering with the current iteration's rendering Jacobian. This overlaps primal and adjoint work but introduces an intentional one-iteration mismatch.

The RB paper originally claimed that Biased I preserves gradient signs. The authors' published errata withdraw this claim and defer to Section 3.2 of Vicini et al. [[13]](#ref-13) for a detailed explanation: each local product preserves its sign when multiplied by positive radiance, but globally summing many differently weighted signed contributions need not preserve the sign. Biased I can still work well and often reduces variance, but it must be described as a heuristic rather than a directionally correct gradient estimator.

For Biased II, if superscripts denote optimization iterations, the propagated quantity is

$$
\delta\boldsymbol{\pi}^{(i)}
=J_f(\boldsymbol{\pi}^{(i)})^T\delta\mathbf y^{(i-1)},
$$

instead of using $\delta\mathbf y^{(i)}$. It is reasonable only when the rendering Jacobian and objective gradient vary slowly between iterations. The paper labels the combined approximation **Biased I + II**.

#### Limitations

While the unbiased algorithm requires constant memory with respect to path length, repeated evaluation of $L_i$ leads to quadratic time complexity. Specifically, along an adjoint path of depth $D$ where every bounce interacts with a differentiable surface, evaluating $Q$ requires launching a recursive primal path-tracing query of depth $D - d$ at each bounce $d$. Summing over all bounces yields $(D - 1) + (D - 2) + \dots + 1 = \mathcal{O}(D^2)$ ray intersections. Although one could attempt to mitigate this overhead by randomly sampling a single evaluation branch per bounce, the resulting estimator suffers from exponential variance growth over deep paths. This is prohibitive for highly scattering media with thousands of events. Biased I reduces that cost to linear time but is not a correct derivative. The formulation above omits moving-visibility derivatives and does not handle derivatives through ideal specular BSDF sampling. Faster gradient evaluation also does not remove nonconvexity or poor conditioning from the inverse problem itself.

---

### Path Replay Backpropagation (Vicini et al., 2021)

Radiative backpropagation achieves a constant memory footprint by computing a fresh primal suffix at each differentiable interaction. However, this nested recursion causes computation time to grow quadratically ($\mathcal{O}(D^2)$) with the number of scattering events. 

Vicini et al. [[13]](#ref-13) propose an elegant alternative called **Path Replay Backpropagation (PRB)**. By leveraging the mathematical invertibility of local light transport Jacobians, PRB computes exact gradients in **linear time ($\mathcal{O}(D)$) and constant memory ($\mathcal{O}(1)$)**. 

Conceptually, PRB splits gradient evaluation into two passes (in practice it is preceded by a separate, de-correlated primal render that produces the loss and adjoint image; see the note after the code below): 
1. **Primal Pass:** Light paths are sampled as usual, but instead of building a massive automatic differentiation (AD) graph, the renderer only records the total path radiance and the random seed.
2. **Adjoint Replay Pass:** The random sequence is replayed to trace the exact same path. As the path unfolds, local derivatives are backpropagated to the scene parameters on the fly by dynamically reconstructing the incident illumination.

{{< figure src="/images/diff-rendering/prb/algorithm.png" id="fig-prb-algorithm" caption="Illustration of linear **$\mathcal{O}(D)$** complexity in Path Replay Backpropagation (PRB). Rather than spawning branching quadratic primal suffix trees, PRB replays the exact same random walk (**green rays**) alongside the adjoint path (**black rays**). Local parameter derivatives ($\frac{\partial f_s}{\partial \boldsymbol{\pi}}$, $\frac{\partial L_e}{\partial \boldsymbol{\pi}}$) are evaluated at each surface hit (**red dots**) in linear time and constant memory. (Image by Vicini et al. [[13]](#ref-13))" width="100%" >}}

#### Dynamic Suffix Reconstruction

To evaluate exact gradients without incurring a prohibitive memory overhead, the adjoint replay pass must accurately reconstruct the incident illumination suffix arriving at each vertex. Explicitly storing this information per vertex would require $\mathcal{O}(D)$ memory. Instead, PRB algebraically recovers this suffix on the fly in $\mathcal{O}(1)$ time by sequentially peeling off emitted contributions.

Consider the total accumulated radiance $L_N$ over a path of $N$ vertices:

$$ 
\begin{aligned}
L_N = \underbrace{L_{e,1} + \beta_1 L_{e,2} + \beta_2 L_{e,3} + \dots + \beta_{N-1} L_{e,N}}_{\text{Total Radiance } L_N} 
\end{aligned}
$$

During the adjoint replay pass, the exact same sequence of vertices is visited in forward order. At the first vertex ($k=1$), the current suffix $L_{\text{current}}$ is obtained by subtracting the local emission $L_{e,1}$ from the total radiance:

$$ 
\begin{aligned}
L_N &= L_{e,1} + \underbrace{\beta_1 L_{e,2} + \beta_2 L_{e,3} + \dots + \beta_{N-1} L_{e,N}}_{\text{Reconstructed Suffix } L_{\text{current}}} \\
&\implies L_{\text{current}} = L_N - L_{e,1}
\end{aligned}
$$

Progressing to the second vertex ($k=2$), the subsequent emission $\beta_1 L_{e,2}$ is subtracted to yield the next suffix:

$$ 
\begin{aligned}
L_{\text{current}} &= \beta_1 L_{e,2} + \underbrace{\beta_2 L_{e,3} + \dots + \beta_{N-1} L_{e,N}}_{\text{Next Suffix}} \\
&\implies L_{\text{next}} = L_{\text{current}} - \beta_1 L_{e,2}
\end{aligned}
$$

In general, the suffix dynamically tracks the remaining path radiance by sequentially removing the local emission at each step $k$:

$$ 
\begin{aligned}
L_{\text{current}} \leftarrow L_{\text{current}} - \beta_{k-1} L_{e,k} 
\end{aligned}
$$

This tracking variable maps directly to the `L -= β * L_e(...)` line of the adjoint pseudocode below.

To formally connect this algebraic tracking variable to incident illumination, we first define the physical incident radiance $L_{i,k}$ actually arriving at vertex $k$. It is the sum of all future emissions, weighted by the relative scattering throughput from that point onward:

$$ 
\begin{aligned}
L_{i,k} &= \underbrace{L_{e,k+1} + \left(\frac{f_{k+1}}{p_{k+1}}\right) L_{e,k+2} + \left(\frac{f_{k+1}}{p_{k+1}} \frac{f_{k+2}}{p_{k+2}}\right) L_{e,k+3} + \dots}_{\text{Incident Radiance } L_{i,k}} \\
&= \underbrace{L_{e,k+1} + \frac{\beta_{k+1}}{\beta_k} L_{e,k+2} + \frac{\beta_{k+2}}{\beta_k} L_{e,k+3} + \dots}_{\text{Incident Radiance } L_{i,k}}
\end{aligned}
$$

If we multiply this physical incident radiance by the accumulated path throughput up to and including the scattering at $k$ (where $\beta_k = \beta_{k-1} \frac{f_k}{p_k}$), we project it into sensor space. This yields the remaining path radiance $L_k$:

$$ 
\begin{aligned}
L_k = \beta_k L_{i,k} = \underbrace{\beta_k L_{e,k+1} + \beta_{k+1} L_{e,k+2} + \beta_{k+2} L_{e,k+3} + \dots}_{\text{Remaining Path Radiance } L_k}
\end{aligned}
$$

Notice that this expression for $L_k$ is mathematically identical to our algebraically reconstructed suffix $L_{\text{current}}$. Therefore, we establish the direct relationship:

$$ 
\begin{aligned}
L_{\text{current}} = \beta_k L_{i,k} = \beta_{k-1} \frac{f_k}{p_k} L_{i,k}
\end{aligned}
$$


<blockquote style="margin: 1.5rem 0; padding: 0.8rem 1.2rem; border-left: 4px solid var(--site-link-color, #1565c0); background: var(--site-blockquote-bg, #f4f6fb); border-radius: 8px;">
<details>
<summary style="cursor: pointer; font-weight: 600;">Proof: Exactness of Constant-Memory Path Replay Backpropagation</summary>
<div style="margin-top: 1rem;">

We seek the gradient of the scalar image loss $\mathcal{J}$ with respect to a specific BSDF evaluation $f_k$. By the chain rule:
$$ \frac{\partial \mathcal{J}}{\partial f_k} = \delta L \frac{\partial L_N}{\partial f_k} $$
where $\delta L$ is the incoming adjoint radiance from the sensor.

Because path throughputs prior to bounce $k$ ($j \leq k$) are independent of $f_k$, their derivatives vanish identically. Applying the derivative strictly to the subsequent terms of the total radiance sum yields:
$$ 
\frac{\partial L_N}{\partial f_k} = \frac{\partial}{\partial f_k} \sum_{j=k+1}^{N} \beta_{j-1} L_{e,j}
$$

Since each downstream throughput $\beta_{j-1}$ depends linearly on $f_k$, its partial derivative is simply $\frac{\beta_{j-1}}{f_k}$. Factoring out $\frac{1}{f_k}$ isolates the reconstructed suffix $L_{\text{current}}$:
$$ 
\frac{\partial L_N}{\partial f_k} = \frac{1}{f_k} \sum_{j=k+1}^{N} \beta_{j-1} L_{e,j} = \frac{1}{f_k} L_{\text{current}}
$$

Substituting the identity $L_{\text{current}} = \beta_{k-1} \frac{f_k}{p_k} L_{i,k}$ into the chain rule expression:
$$ 
\frac{\partial \mathcal{J}}{\partial f_k} = \delta L \cdot \frac{1}{f_k} \left( \beta_{k-1} \frac{f_k}{p_k} L_{i,k} \right) = \delta L \cdot \beta_{k-1} \frac{L_{i,k}}{p_k}
$$

The factor $f_k$ cancels out. This algebraic result proves that dynamically tracking $L_{\text{current}}$ and dividing by $f_k$ evaluates the exact gradient multiplier on the fly, eliminating the need to construct or retain an automatic differentiation graph.

**Continuous Path Unrolling and Intermediate Gradient Flow**

This discrete index cancellation has a direct physical analogue in the continuous formulation of light transport. Differentiating outgoing radiance $L_o$ at a surface point $\mathbf{x}_0$ splits the integral into two components via the product rule:
$$ 
\partial_{\boldsymbol{\pi}} L_o(\mathbf{x}_0, \boldsymbol{\omega}_0) = \int_{\mathbb{S}^2} \Bigg[ {\color{#3b82f6}\underbrace{(\partial_{\boldsymbol{\pi}} f_s) \cdot L_i}_{\text{Term A}}} + {\color{#ff6b6b}\underbrace{f_s \cdot (\partial_{\boldsymbol{\pi}} L_i)}_{\text{Term B}}} \Bigg] \mathrm{d}\boldsymbol{\omega}_1
$$

Here, ${\color{#3b82f6}\text{Term A}}$ captures the local material derivative under unperturbed incident illumination, while ${\color{#ff6b6b}\text{Term B}}$ accounts for the recursive change in incoming radiance. 

To see why detaching the incident illumination state during local backpropagation does not lose multi-bounce gradient flow, consider unrolling a two-bounce path ($\mathbf{x}_0 \to \mathbf{x}_1 \to \mathbf{x}_2$):
$$ 
L_o(\mathbf{x}_0, \boldsymbol{\omega}_0) = \int_{\mathbb{S}^2} f_s(\mathbf{x}_0, \boldsymbol{\omega}_1, \boldsymbol{\omega}_0) \left[ \int_{\mathbb{S}^2} f_s(\mathbf{x}_1, \boldsymbol{\omega}_2, -\boldsymbol{\omega}_1) L_e(\mathbf{x}_2, -\boldsymbol{\omega}_2) \, \mathrm{d}\boldsymbol{\omega}_2 \right] \mathrm{d}\boldsymbol{\omega}_1
$$

Differentiating the unrolled integral under the assumption of a static emitter ($\partial_{\boldsymbol{\pi}} L_e = 0$) evaluates ${\color{#ff6b6b}\text{Term B}}$ at $\mathbf{x}_0$, for a single fixed direction $\boldsymbol{\omega}_1$, as:
$$ 
{\color{#ff6b6b}\text{Term B}_{\mathbf{x}_0}} = f_s(\mathbf{x}_0) \int_{\mathbb{S}^2} {\color{#3b82f6}\underbrace{\partial_{\boldsymbol{\pi}} f_s(\mathbf{x}_1) \cdot L_e(\mathbf{x}_2)}_{\text{Term A at vertex } \mathbf{x}_1}} \mathrm{d}\boldsymbol{\omega}_2
$$

Notice the equivalence: **${\color{#ff6b6b}\text{Term B}}$ at vertex $\mathbf{x}_0$ is identically equal to ${\color{#3b82f6}\text{Term A}}$ at the subsequent vertex $\mathbf{x}_1$, scaled by the local throughput $f_s(\mathbf{x}_0)$.** 

Evaluating ${\color{#ff6b6b}\text{Term B}}$ recursively at $\mathbf{x}_0$ is therefore redundant: when the adjoint replay pass advances to $\mathbf{x}_1$, evaluating ${\color{#3b82f6}\text{Term A}_{\mathbf{x}_1}}$ with the accumulated throughput after scattering at $\mathbf{x}_0$ ($f_s(\mathbf{x}_0)$ in this integral form, $f_s(\mathbf{x}_0)/p(\boldsymbol{\omega}_1)$ in the Monte Carlo estimator) automatically computes the exact contribution required by ${\color{#ff6b6b}\text{Term B}_{\mathbf{x}_0}}$. Consequently, PRB detaches the illumination state at each bounce without discarding any downstream gradient signal.

---

**Implementation in Adjoint Replay**

In practical code, these mathematical properties translate directly into two localized operations per bounce:
1. **Dynamic Suffix Peeling:** The total radiance accumulator is decremented by local emission, `L = L - Le.detach()`, maintaining $L_{\text{current}} = \beta_k L_{i,k} = \beta_{k-1} \frac{f_k}{p_k} L_{i,k}$.
2. **Local Backward Step:** Dividing $L_{\text{current}}$ by $f_k$ via `relative_grad(f_s)` isolates $\beta_{k-1} \frac{L_{i,k}}{p_k}$, accumulating ${\color{#3b82f6}\text{Term A}_k}$ directly into parameter gradients with zero graph retention.

</div>
</details>
</blockquote>


#### Algorithmic Implementation (Detached PRB)

This algebraic collapse maps elegantly into two constant-memory passes.

**Primal Phase:** The first phase determines the total radiance `L` accumulated by the path without tracking gradients.
```python
# Pass 1: Primal path tracing pass
def sample_path(ray):
    L = 0
    β = 1
    for i in range(N):
        L += β * L_e(...)
        ω_i, bsdf_value, bsdf_pdf = sample_bsdf(...)
        β *= bsdf_value / bsdf_pdf
    return L
```

**Adjoint Phase:** The second phase replays the exact same random walk. By dynamically reconstructing the required radiance suffix on the fly, PRB accumulates the local parameter gradients directly in constant memory, completely bypassing the need to store a global AD computation graph.

```python
# Pass 2: Adjoint replay pass
def sample_path_adjoint(ray, L, δL):
    β = 1
    δ_π = 0
    for i in range(N):
        L -= β * L_e(...)
        ω_i, bsdf_value, bsdf_pdf = sample_bsdf(...)
        δ_π += backward_grad(bsdf_value, δL * L / bsdf_value)
        β *= bsdf_value / bsdf_pdf
    return δ_π
```

<blockquote style="margin: 1.5rem 0; padding: 0.8rem 1.2rem; border-left: 4px solid var(--site-link-color, #1565c0); background: var(--site-blockquote-bg, #f4f6fb); border-radius: 8px;">
<details>
<summary style="cursor: pointer; font-weight: 600;">Code: Path Replay Backpropagation (PRB) PyTorch Implementation</summary>
<div style="margin-top: 1rem;">

```python
import torch
from scene import Scene
from camera import Camera
from ray import Ray


def relative_grad(x, eps=1e-10):
    x_d = x.detach()
    safe = x_d.abs() > eps
    denom = torch.where(safe, x_d, torch.ones_like(x_d))
    return torch.where(safe, x / denom, torch.zeros_like(x))


def _flip_normal(n, d):
    """Flip shading normal to face against the ray direction."""
    return torch.where((n * d).sum(-1, keepdim=True) > 0, -n, n)


class PRBPathTracer:
    """Path Replay Backpropagation (Vicini et al. 2021)."""

    def __init__(self, max_depth=5, num_samples=128):
        self.max_depth = max_depth
        self.num_samples = num_samples

        self.seed = 42
        self._primal_samples = []

    def sample_path(self, scene: Scene, camera: Camera, seed: int = 42):
        self.seed = seed
        torch.manual_seed(seed)

        self._primal_samples.clear()
        accum = torch.zeros_like(camera.origins)

        with torch.no_grad():
            for _ in range(self.num_samples):
                ray = camera.sample()
                L = torch.zeros_like(ray.origins)
                throughput = torch.ones_like(ray.origins)

                for _ in range(self.max_depth):
                    si = scene.intersect(ray)
                    valid = si.is_valid()
                    n = _flip_normal(si.n, ray.dirs)

                    L += torch.where(valid, throughput * si.emission, 0.0)
                    wi, bsdf_value, bsdf_pdf = si.bsdf.sample(-ray.dirs, n)
                    throughput = torch.where(valid & (bsdf_pdf > 1e-8), throughput * bsdf_value / torch.clamp(bsdf_pdf, min=1e-8), 0.0)
                    ray = Ray(si.p + n * 1e-3, wi)

                self._primal_samples.append(L)
                accum += L

        return accum / self.num_samples

    def sample_adjoint(self, scene: Scene, camera: Camera, _primal_img, dL):
        torch.manual_seed(self.seed)

        scale = dL / self.num_samples

        for sample_idx in range(self.num_samples):
            ray = camera.sample()
            ray = Ray(ray.origins.detach(), ray.dirs.detach())
            L = self._primal_samples[sample_idx]
            throughput = torch.ones_like(ray.origins)

            for _ in range(self.max_depth):
                si = scene.intersect(ray)
                valid = si.is_valid()
                n = _flip_normal(si.n, ray.dirs)

                # L -= β · L_e  ->  L is now suffix radiance R_k
                Le = throughput.detach() * si.emission
                Le = torch.where(valid, Le, torch.zeros_like(Le))
                L = L - Le.detach()

                # same random stream -> identical (wi, w)
                wi, bsdf_value, bsdf_pdf = si.bsdf.sample(-ray.dirs, n)

                # differentiable f_s re-evaluation
                f_s = si.bsdf.eval((-ray.dirs).detach(), n, wi.detach())

                # dπ += J_{Le}^T(dL)  +  J_{f_s}^T(dL * R_k / f_s)
                Lo = Le + torch.where(valid, L * relative_grad(f_s), 0.0)
                (scale.detach() * Lo).sum().backward()

                # advance (fully detached)
                with torch.no_grad():
                    throughput = torch.where(valid & (bsdf_pdf > 1e-8), throughput * bsdf_value / torch.clamp(bsdf_pdf, min=1e-8),
                                             torch.zeros_like(throughput))
                    ray = Ray((si.p + n * 1e-3).detach(), wi.detach())
```
</div>
</details>
</blockquote>

> **Note on seeding.** The class above only implements the replay mechanics. For an unbiased gradient, `dL` must come from an independently seeded primal render: PRB always performs three rendering steps (PRB, Sec. 4.2). First, an ordinary primal image is rendered with a seed that de-correlates it from the next two steps; it is used to evaluate the loss and produce the adjoint image `dL`. Second, `sample_path` is run with a fresh seed $s$ to record each path's $L$ (the replay-prep pass). Third, `sample_adjoint` replays the same seed $s$. If `dL` is computed from the image returned by the same `sample_path` call that is later replayed, the adjoint image and the replayed derivative estimate share their Monte Carlo samples, so they are correlated and $\mathbb{E}[XY] \neq \mathbb{E}[X]\,\mathbb{E}[Y]$, which biases the gradient (RB, Sec. 3.2; Azinović et al. [[19]](#ref-19)).


**Sanity check against finite differences.** A good habit with any adjoint implementation is to compare it against finite differences on a parameter where both should agree. Albedo is such a parameter: changing it does not move any visibility boundary, so the detached PRB estimator has no missing boundary term. In {{< figref "fig-prb-vs-fd-albedo" >}}, the PRB gradient image from the implementation above reproduces the structure and magnitude (both peak at roughly 8–9) of the finite-difference image. PRB gets it from a single primal and adjoint pass, while FD needs an extra render for every parameter.

{{< figure src="/images/diff-rendering/prb_vs_fd_albedo_gradient.png" id="fig-prb-vs-fd-albedo" caption="Albedo gradient of the teapot scene: finite differences ($h = 0.1$) vs. Path Replay Backpropagation, both computed with the Nabla renderer. Albedo does not affect visibility, so the two should agree. FD and PRB share one color scale; the last panel is their difference." width="100%" >}}

For a geometric parameter such as a translation, the same comparison would *not* agree. Detached PRB only estimates the interior term, and the silhouette and shadow-boundary contributions visible in the FD translation gradient earlier have to come from one of the boundary estimators of the previous section.

#### Iterative Jacobian Inversion

The replay principle has an elegant algebraic interpretation in terms of loop state transitions and local Jacobian inversion.

Consider path tracing as the repeated composition of a loop transition function $h$. In a basic path tracer, the loop state is $\mathbf{z} = (L, \beta)$ initialized to $\mathbf{z}_0 = (0, 1)$. At step $k$, $h$ updates the state:

$$
\mathbf{z}_k = h(\boldsymbol{\pi}, \mathbf{z}_{k-1}), \qquad h(\boldsymbol{\pi}, L, \beta) = \big(L + \beta L_e(\dots), \, \beta f_s(\dots)\big)
$$

(omitting the division by sampling density for clarity). After $N$ bounces, the accumulated state is the $N$-fold composition:

$$
(L(\boldsymbol{\pi}), \beta(\boldsymbol{\pi})) = h^{(N)}(\boldsymbol{\pi}, L_0, \beta_0) = h(\boldsymbol{\pi}, h(\boldsymbol{\pi}, \dots h(\boldsymbol{\pi}, L_0, \beta_0)\dots))
$$

Differentiating this composition with respect to scene parameters $\boldsymbol{\pi}$ via the multivariate chain rule gives:

$$
\partial_{\boldsymbol{\pi}} (L(\boldsymbol{\pi}), \beta(\boldsymbol{\pi})) = \sum_{k=1}^N \left[ \prod_{j=k+1}^N J_h(L_j, \beta_j) \right] \partial_{\boldsymbol{\pi}} h(\boldsymbol{\pi}, L_{k-1}, \beta_{k-1})
$$

There are three architectural ways to evaluate this chain-rule expression:
1. **Conventional Reverse-Mode AD:** Store all intermediate activations $(L_k, \beta_k)$ in memory and backpropagate in reverse order (requiring $\mathcal{O}(D)$ memory).
2. **Primal Program Inversion (Reversible Computing):** Invert the entire forward computation to re-evaluate states during the backward pass (as in Reversible Residual Networks [[20]](#ref-20)).
3. **Local Jacobian Inversion (PRB):** Rather than inverting the primal program, invert the low-dimensional *local Jacobian matrix* $J_h$ relating adjacent loop states.

For the transition function $h$, the single-step Jacobian is:

$$
J_h = \begin{pmatrix} 1 & L_e(\dots) \\ 0 & f_s(\dots) \end{pmatrix}
$$

Multiplying these matrices over the suffix from vertex $k+1$ to $N$ yields the suffix Jacobian product:

$$
J_{h,k} = \prod_{j=k+1}^N J_h(L_j, \beta_j) = \begin{pmatrix} 1 & L_{k,N} \\ 0 & \beta_{k,N} \end{pmatrix}
$$

where $L_{k,N}$ and $\beta_{k,N}$ denote the accumulated incident radiance and throughput from vertex $k$ to $N$. This reveals that the physical indirect illumination suffix is literally an entry of the accumulated Jacobian product.

Expanding the parametric derivative $\partial_{\boldsymbol{\pi}} h(\boldsymbol{\pi}, L_{k-1}, \beta_{k-1}) = \begin{pmatrix} \beta_{k-1}\partial_{\boldsymbol{\pi}} L_e \\ \beta_{k-1}\partial_{\boldsymbol{\pi}} f_s \end{pmatrix}$ into the chain rule yields:

$$
\begin{aligned}
\partial_{\boldsymbol{\pi}} (L(\boldsymbol{\pi}), \beta(\boldsymbol{\pi})) &= \sum_{k=1}^N \begin{pmatrix} 1 & L_{k,N} \\ 0 & \beta_{k,N} \end{pmatrix} \left[ \begin{pmatrix} \beta_{k-1} \\ 0 \end{pmatrix} \partial_{\boldsymbol{\pi}} L_e + \begin{pmatrix} 0 \\ \beta_{k-1} \end{pmatrix} \partial_{\boldsymbol{\pi}} f_s \right] \\
&= \sum_{k=1}^N \beta_{k-1} \begin{pmatrix} 1 & L_{k,N} \\ 0 & \beta_{k,N} \end{pmatrix} \begin{pmatrix} \partial_{\boldsymbol{\pi}} L_e \\ \partial_{\boldsymbol{\pi}} f_s \end{pmatrix}
\end{aligned}
$$

In rendering, only the first component ($\partial_{\boldsymbol{\pi}} L$) is needed. Extracting the top row gives:

$$
\partial_{\boldsymbol{\pi}} L = \sum_{k=1}^N \beta_{k-1} \Big( \partial_{\boldsymbol{\pi}} L_e + L_{k,N} \partial_{\boldsymbol{\pi}} f_s \Big)
$$

During the adjoint replay pass, as we sequentially subtract the current emitted radiance and divide by $f_s$, we are iteratively applying the inverse Jacobian matrix:

$$
J_h^{-1} = \begin{pmatrix} 1 & -L_e(\dots)/f_s(\dots) \\ 0 & 1/f_s(\dots) \end{pmatrix}
$$

Because $J_h$ is only $2\times 2$, its inverse has the closed form above and costs one division. In the attached case the analogous step inverts the $4\times 4$ ray Jacobian $J_{\text{ray}}$, which becomes singular after diffuse scattering and needs the stochastic regularization described below. Both the division by $f_s$ and the running subtraction of emission can lose precision when one vertex dominates the path's contribution (PRB, Sec. 4.1).

#### Attached Sampling and Specular Paths

Detached differentiation cannot optimize parameters that move ideal specular samples, such as the index of refraction, geometry, or normals of smooth dielectrics and conductors. To include these dependencies, write inverse-transform sampling as a parameter-dependent map $\mathbf{x} = T(\mathbf{u}, \boldsymbol{\pi})$ from $\mathbf{u} \in [0, 1]^n$ to path space.
The reparameterized pixel integral is

$$ I_j(\boldsymbol{\pi}) = \int_{[0,1]^n} \frac{f_j(T(\mathbf{u}, \boldsymbol{\pi}), \boldsymbol{\pi})}{p(T(\mathbf{u}, \boldsymbol{\pi}), \boldsymbol{\pi})} \, \mathrm{d}\mathbf{u}. $$

Differentiating while keeping $\mathbf{u}$ fixed gives the attached estimator

$$ \partial_{\boldsymbol{\pi}} I_j = \int_{[0,1]^n} \partial_{\boldsymbol{\pi}} \left[ \frac{f_j(T(\mathbf{u}, \boldsymbol{\pi}), \boldsymbol{\pi})}{p(T(\mathbf{u}, \boldsymbol{\pi}), \boldsymbol{\pi})} \right] \mathrm{d}\mathbf{u}. $$

The numerator contains both the explicit material derivative and the motion of the sampled path:

$$ \partial_{\boldsymbol{\pi}} f_j(T, \boldsymbol{\pi}) = \partial_{\boldsymbol{\pi}} f_j(\mathbf{x}, \boldsymbol{\pi}) \big|_{\mathbf{x}=T} + \partial_{\mathbf{x}} f_j(T, \boldsymbol{\pi}) \partial_{\boldsymbol{\pi}} T. $$

A perturbation at one interaction therefore changes all later vertices and their BSDF and emission factors. PRB reconstructs this non-local dependence using the differential relationship between adjacent path segments. A ray can be represented by two local surface coordinates at its origin and two at its endpoint, reducing the Jacobian between adjacent segments to a $4 \times 4$ matrix. Explicitly propagating these small ray, throughput, and radiance Jacobians carries all derivative information between interactions without storing a path-length AD graph. A position-position parameterization keeps the matrix entries dimensionally compatible and is better conditioned than mixing positions and angles.

```python
# Pass 1: Primal path tracing pass (Attached)
def sample_path(ray):
    L = 0
    β = 1
    J_L = 0_3,4
    J_β = 0_3,4
    J_ray = I_4
    for i in range(N):
        L += β * L_e(...)
        ω_i, bsdf_value, bsdf_pdf = sample_bsdf(...)
        bsdf_weight = bsdf_value / bsdf_pdf
        ray_prime = spawn_ray(ω_i, ...)

        # Compute the directional radiance derivative
        J_ray_prime, J_bsdf, J_L_e = forward_grad(ray, {ray_prime, bsdf_weight, L_e})
        J_bsdf = J_bsdf @ J_ray
        J_L_e  = J_L_e  @ J_ray
        J_ray  = J_ray_prime @ J_ray
        J_L   += β * J_L_e + L_e * J_β
        J_β    = bsdf_weight * J_β + β * J_bsdf
        β     *= bsdf_weight
    return L, J_L


# Pass 2: Adjoint replay pass (Attached)
def sample_path_adjoint(ray, L, J_L, δL):
    β = 1
    J_ray = I_4
    δ_π = 0
    for i in range(N):
        L -= β * L_e(...)
        ω_i, bsdf_value, bsdf_pdf = sample_bsdf(...)
        bsdf_weight = bsdf_value / bsdf_pdf
        ray_prime = spawn_ray(ω_i, ...)

        J_ray_prime, J_bsdf, J_L_e = forward_grad(ray, {ray_prime, bsdf_weight, L_e})
        J_bsdf = J_bsdf @ J_ray
        J_L_e  = J_L_e  @ J_ray
        J_ray  = J_ray_prime @ J_ray

        # Update the directional radiance derivative
        J_L -= L / bsdf_weight * J_bsdf + β * J_L_e
        J_L_prime = J_L @ (J_ray)^-1

        # Backpropagate gradients of the current BSDF value
        δ_π += backward_grad(bsdf_weight, δL * L / bsdf_weight)
        # Backpropagate through shading frame and BSDF sampling calculation
        δ_π += backward_grad(ray_prime, δL @ J_L_prime)

        β *= bsdf_weight
    return δ_π
```

#### Stochastic Regularization and Moving Discontinuities

The adjacent-ray Jacobian is singular when a sampling map does not depend on the incident segment, as with diffuse scattering. PRB regularizes it with

$$ J_{\text{ray}}^\lambda = J_{\text{ray}} + \lambda I_4 \operatorname{sign}\left(u - \frac{1}{2}\right), \quad u \sim \mathcal{U}(0, 1). $$

The perturbation has zero mean, and the same draw is reused by the correlated evaluations. This regularizes the inversion while preserving the estimator expectation.

Attached sampling may also turn a static discontinuity into one that moves with $\boldsymbol{\pi}$. Replay does not account for the resulting boundary term. An auxiliary reparameterization can slow or stop the sampling-map motion near discontinuities; alternatively, a boundary estimator must supply the missing term if unbiased geometry derivatives are required.

#### Differentiable Delta Tracking (Volumetric Rendering)

Path replay backpropagation is especially crucial for volumetric transport in participating media (e.g., clouds, smoke, tissue), where paths easily reach thousands of scattering interactions (Vicini et al. [[13]](#ref-13), Section 4.4). 

The $\mathcal{O}(D^2)$ complexity of standard Radiative Backpropagation is computationally prohibitive for these deep volumes. Furthermore, unbiased null-collision methods (like **delta tracking**) introduce discrete random decisions regarding real vs. fictitious collisions. By applying PRB to the volumetric radiative transfer equation, PRB isolates gradients with respect to the continuous absorption and scattering coefficients, ignoring the discontinuous sampling decisions. This unlocks unbiased volumetric derivatives in strictly linear time.

#### Complexity and Scope

The computational complexity and capabilities of the Path Replay Backpropagation framework are summarized below. For a light path of length $D$:

| Method | Time | Path Storage | Unbiased Version | Specular | Volumetric |
|---|---:|---:|:---:|:---:|:---:|
| Conventional reverse-mode AD | $\mathcal{O}(D)$ | $\mathcal{O}(D)$ | Yes | Yes | Yes (graph memory explodes) |
| Radiative Backpropagation | $\mathcal{O}(D^2)$ | $\mathcal{O}(1)$ | Yes | No | Yes (RB paper, Appendix A.1) |
| Biased Radiative Backprop ($L_i = 1$) | $\mathcal{O}(D)$ | $\mathcal{O}(1)$ | No | No | Yes |
| **Path Replay Backpropagation** | **$\mathcal{O}(D)$** | **$\mathcal{O}(1)$** | **Yes** | **Yes** | **Yes** |

None of the rows above account for moving visibility discontinuities on their own; that term has to come from one of the boundary estimators of the previous section.

PRB strictly removes the path-length memory and time bottlenecks, bringing the asymptotic cost of unbiased differentiable rendering (linear time, constant memory per path) in line with forward path tracing, at the price of an extra replay pass.

## Conclusion

Differentiable rendering bridges the gap between physics-based light transport and gradient-based optimization. As we have seen, taking the derivative of a rendering algorithm is far from trivial, and the field's progress splits cleanly along two axes.

The first is *correctness in the presence of moving discontinuities*. The Reynolds transport theorem says what the missing gradient is; the disagreement is over how to estimate it. Edge sampling finds the silhouette and integrates over it directly, reparameterization and warped-area sampling refuse to look for it and absorb it into the interior instead (the latter fixing the former's bias via the divergence theorem), and projective sampling recovers it from samples the renderer was already generating.

The second is *cost*. Once the differential rendering equation makes the recursion explicit, the problem becomes propagating gradients through arbitrarily long paths without recording them. Radiative Backpropagation reframes that propagation as a second transport simulation and buys $\mathcal{O}(1)$ memory at the price of quadratic time; Path Replay Backpropagation recovers linear time by inverting the local loop Jacobian instead of storing it.

While the foundational theory operates on standard geometric representations and path-tracing operators, translating these concepts into robust, scalable, and low-variance algorithms remains an exciting area of active research. 

### Further Reading
For those interested in exploring state-of-the-art developments and modern inverse rendering frameworks, consider the following resources:

*   **Mitsuba 3 Documentation:** A highly flexible, retargetable forward and differentiable renderer. [Read the docs](https://mitsuba.readthedocs.io/en/stable/)
*   **Differentiable Signed Distance Function Rendering** (Vicini et al., 2022) [[3]](#ref-3): Optimizing geometry using implicit SDFs to allow topological changes. [DOI: 10.1145/3528223.3530139](https://doi.org/10.1145/3528223.3530139)
*   **A Simple Approach to Differentiable Rendering of SDFs** (Wang et al., 2024) [[4]](#ref-4): Exchanging unbiasedness for low variance and structural simplicity in SDF rendering. [DOI: 10.1145/3680528.3687573](https://doi.org/10.1145/3680528.3687573)
*   **Many-Worlds Inverse Rendering** (Zhang et al., 2025) [[6]](#ref-6): Avoiding local minima by evaluating a superposition of independent surface hypotheses. [DOI: 10.1145/3767318](https://doi.org/10.1145/3767318)


## References

1. <span id="ref-1"></span>Zhao, Shuang, Wenzel Jakob, and Tzu-Mao Li. *“Physics-Based Differentiable Rendering: A Comprehensive Introduction.”* *ACM SIGGRAPH 2020 Courses*, 2020. [https://dl.acm.org/doi/10.1145/3388769.3407454](https://dl.acm.org/doi/10.1145/3388769.3407454).

2. <span id="ref-2"></span>Vicini, Delio. *“Efficient and Accurate Physically-Based Differentiable Rendering.”* *EPFL PhD Thesis*, 2022. [https://dvicini.github.io/phdthesis/](https://dvicini.github.io/phdthesis/).

3. <span id="ref-3"></span>Vicini, Delio, Sébastien Speierer, and Wenzel Jakob. *“Differentiable Signed Distance Function Rendering.”* *ACM Transactions on Graphics (TOG)*, 41(4), Article 125, 2022. [https://doi.org/10.1145/3528223.3530139](https://doi.org/10.1145/3528223.3530139). [https://rgl.epfl.ch/publications/Vicini2022SDF](https://rgl.epfl.ch/publications/Vicini2022SDF).

4. <span id="ref-4"></span>Wang, Zichen, Xi Deng, Ziyi Zhang, Wenzel Jakob, and Steve Marschner. *“A Simple Approach to Differentiable Rendering of SDFs.”* *SIGGRAPH Asia 2024 Conference Papers*, Article 119, 2024. [https://doi.org/10.1145/3680528.3687573](https://doi.org/10.1145/3680528.3687573).

5. <span id="ref-5"></span>Zhang, Ziyi, Nicolas Roussel, and Wenzel Jakob. *“Projective Sampling for Differentiable Rendering of Geometry.”* *ACM Transactions on Graphics (TOG)*, 42(6), Article 212, 2023. [https://doi.org/10.1145/3618385](https://doi.org/10.1145/3618385). [https://rgl.epfl.ch/publications/Zhang2023Projective](https://rgl.epfl.ch/publications/Zhang2023Projective).

6. <span id="ref-6"></span>Zhang, Ziyi, Nicolas Roussel, and Wenzel Jakob. *“Many-Worlds Inverse Rendering.”* *ACM Transactions on Graphics (TOG)*, 45(1), 2026 (published online 2025). [https://rgl.epfl.ch/publications/Zhang2025MW](https://rgl.epfl.ch/publications/Zhang2025MW).

7. <span id="ref-7"></span>Nimier-David, Merlin, Sébastien Speierer, Benoît Ruiz, and Wenzel Jakob. *“Radiative Backpropagation: An Adjoint Method for Lightning-Fast Differentiable Rendering.”* *ACM Transactions on Graphics (TOG)*, 39(4), Article 146, 2020. [https://doi.org/10.1145/3386569.3392406](https://doi.org/10.1145/3386569.3392406). [https://rgl.epfl.ch/publications/NimierDavid2020Radiative](https://rgl.epfl.ch/publications/NimierDavid2020Radiative). [Errata (2021-08-31)](https://rgl.epfl.ch/publications/NimierDavid2020Radiative).

8. <span id="ref-8"></span>Bangaru, Sai Praveen, Tzu-Mao Li, and Frédo Durand. *“Unbiased Warped-Area Sampling for Differentiable Rendering.”* *ACM Transactions on Graphics (TOG)*, 39(6), Article 245, 2020. [https://doi.org/10.1145/3414685.3417833](https://doi.org/10.1145/3414685.3417833). [Author version and errata](https://people.csail.mit.edu/sbangaru/projects/was-2020/index.html).

9. <span id="ref-9"></span>Zhang, Cheng, Bailey Miller, Kai Yan, Ioannis Gkioulekas, and Shuang Zhao. *“Path-Space Differentiable Rendering.”* *ACM Transactions on Graphics (TOG)*, 39(4), Article 143, 2020. [https://doi.org/10.1145/3386569.3392383](https://doi.org/10.1145/3386569.3392383).

10. <span id="ref-10"></span>Li, Tzu-Mao, Miika Aittala, Frédo Durand, and Jaakko Lehtinen. *“Differentiable Monte Carlo Ray Tracing through Edge Sampling.”* *ACM Transactions on Graphics (TOG)*, 37(6), Article 222, 2018. [https://doi.org/10.1145/3272127.3275109](https://doi.org/10.1145/3272127.3275109).

11. <span id="ref-11"></span>Loubet, Guillaume, Nicolas Holzschuch, and Wenzel Jakob. *“Reparameterizing Discontinuous Integrands for Differentiable Rendering.”* *ACM Transactions on Graphics (TOG)*, 38(6), Article 228, 2019. [https://doi.org/10.1145/3355089.3356510](https://doi.org/10.1145/3355089.3356510).

12. <span id="ref-12"></span>Zeltner, Tizian, Sébastien Speierer, Iliyan Georgiev, and Wenzel Jakob. *“Monte Carlo Estimators for Differential Light Transport.”* *ACM Transactions on Graphics (TOG)*, 40(4), Article 78, 2021. [https://doi.org/10.1145/3450626.3459807](https://doi.org/10.1145/3450626.3459807).

13. <span id="ref-13"></span>Vicini, Delio, Sébastien Speierer, and Wenzel Jakob. *“Path Replay Backpropagation: Differentiating Light Paths using Constant Memory and Linear Time.”* *ACM Transactions on Graphics (TOG)*, 40(4), Article 108, 2021. [https://doi.org/10.1145/3450626.3459804](https://doi.org/10.1145/3450626.3459804).

14. <span id="ref-14"></span>Zhang, Cheng, Lifan Wu, Changxi Zheng, Ioannis Gkioulekas, Ravi Ramamoorthi, and Shuang Zhao. *“A Differential Theory of Radiative Transfer.”* *ACM Transactions on Graphics (TOG)*, 38(6), Article 227, 2019. [https://doi.org/10.1145/3355089.3356522](https://doi.org/10.1145/3355089.3356522).

15. <span id="ref-15"></span>Müller, Thomas, Markus Gross, and Jan Novák. *“Practical Path Guiding for Efficient Light Transport Simulation.”* *Computer Graphics Forum (Proc. EGSR)*, 36(4), 91–100, 2017. [https://doi.org/10.1111/cgf.13227](https://doi.org/10.1111/cgf.13227).

16. <span id="ref-16"></span>Belongie, Serge. *“Rodrigues' Rotation Formula.”* *MathWorld--A Wolfram Web Resource*, 2019. [https://mathworld.wolfram.com/RodriguesRotationFormula.html](https://mathworld.wolfram.com/RodriguesRotationFormula.html).

17. <span id="ref-17"></span>Yan, Kai, Christoph Lassner, Brian Budge, Zhao Dong, and Shuang Zhao. *“Efficient Estimation of Boundary Integrals for Path-Space Differentiable Rendering.”* *ACM Transactions on Graphics (TOG)*, 41(4), 2022.

18. <span id="ref-18"></span>Veach, Eric. *“Robust Monte Carlo Methods for Light Transport Simulation.”* *PhD Dissertation, Stanford University*, 1997.

19. <span id="ref-19"></span>Azinović, Dejan, Tzu-Mao Li, Anton Kaplanyan, and Matthias Nießner. *“Inverse Path Tracing for Joint Material and Lighting Estimation.”* *Proceedings of Computer Vision and Pattern Recognition (CVPR)*, IEEE, 2019.

20. <span id="ref-20"></span>Gomez, Aidan N., Mengye Ren, Raquel Urtasun, and Roger B. Grosse. *“The Reversible Residual Network: Backpropagation Without Storing Activations.”* *NIPS*, 2017.
