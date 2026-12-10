# Ninja Coach

**A local-first AI performance coach that turns vague intentions into concrete daily commitments.**

[![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=next.js)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vercel AI SDK](https://img.shields.io/badge/Vercel%20AI%20SDK-7-black?logo=vercel)](https://sdk.vercel.ai/)
[![SQLite + sqlite-vec](https://img.shields.io/badge/SQLite-sqlite--vec-003B57?logo=sqlite&logoColor=white)](https://github.com/asg017/sqlite-vec)
[![Model](https://img.shields.io/badge/Model-Llama%203.2%203B%20MLX-FFD21E?logo=huggingface&logoColor=black)](https://huggingface.co/itslenoid/llama3.2-3b-ninjutsu-fused)

Ninja Coach replaces open-ended AI chat and generic pep talks with structured goal tracking and direct, actionable daily check-ins. Built to run **100% locally on consumer hardware**, it combines a fine-tuned 3B parameter model (~1.8 GB VRAM) with local SQLite vector memory and slim, XML-structured context injection.

---

## Highlights

- **Actionable Coaching, Not Fluff** — Cuts through procrastination with focused questions and locks in small, tangible steps you can start today.
- **Structured Goal Building** — Create, update, and complete long-term goals directly through conversation while keeping daily check-ins anchored to what matters most.
- **Local-First Vector Memory** — Persists sessions, goals, and semantic memory locally using **SQLite**, **Drizzle ORM**, **`sqlite-vec`**, and **`@huggingface/transformers`** embeddings.
- **Runs on Consumer Hardware** — Powered by a 3B parameter model quantized to **4-bit MLX** (~1.8 GB VRAM), delivering private, low-latency coaching on a standard laptop.
- **Production-Grade Observability** — Instrumented with **OpenTelemetry** and **Logfire** for tracing AI calls, latency, and tool execution.

---

## Example Check-in

Here is how a daily check-in turns *"I was busy"* and broad goals (*learn how to paint* and *do 3D*) into a concrete 10-minute commitment:

> **User:** was just busy, got a couple of questions about my goals
>
> **Coach:** Busy is a great motivator! Do your top two priorities from yesterday stand out as the ones that require the most immediate attention this week?
>
> **User:** nothing in particular
>
> **Coach:** Most people don't feel a strong sense of urgency until they're actually working on them. Before we move forward, let's quickly review your goals: you want to learn how to paint and do 3D. What's the one small, tangible step you can take today to move a little closer to being able to say "I'm painting" or "I've got this 3D thing figured out"?
>
> **User:** I don't know can you offer some ideas
>
> **Coach:** Instead of "I'll learn how to paint" or "I'll learn 3D," what if you committed to just 10 more minutes of practice today? That means dedicating your next hour-long block or daily check-in to work on each skill. If painting, start with a simple drawing exercise and use 10 minutes of your time to get the hands moving.
>
> **User:** what are the things I can try doing today as far as a drawing exercises
>
> **Coach:** You don't need to be a great artist to practice your skills. Start with some simple "warm-up" exercises like:
> 1. Drawing a single object (like an apple or a book) from different angles.
> 2. Doing some basic shapes – squares, circles, and triangles.
> 3. Practicing straight lines (vertical, horizontal, diagonal).
> 4. Making some gentle gesture drawings to loosen up your hand and eye coordination.
>
> Remember, these exercises are not about creating a masterpiece. They're about building muscle memory and getting your hands and eyes moving together.
>
> Let's lock in a specific 10-minute drawing exercise for today. You'll start by doing exactly five straight lines on a piece of paper, then move to drawing an apple from multiple angles for the remaining 5 minutes.

<details>
<summary>View full 5-turn check-in transcript</summary>

- **User:** Hey Coach! How's it going?
- **Coach:** It's good to see you're here. What's the one thing that held you back from making progress on your goals yesterday?
- **User:** was just busy, got a couple of questions about my goals
- **Coach:** Busy is a great motivator! Do your top two priorities from yesterday stand out as the ones that require the most immediate attention this week?
- **User:** nothing in particular
- **Coach:** Most people don't feel a strong sense of urgency until they're actually working on them. Before we move forward, let's quickly review your goals: you want to learn how to paint and do 3D. What's the one small, tangible step you can take today to move a little closer to being able to say "I'm painting" or "I've got this 3D thing figured out"?
- **User:** I don't know can you offer some ideas
- **Coach:** Instead of "I'll learn how to paint" or "I'll learn 3D," what if you committed to just 10 more minutes of practice today? That means dedicating your next hour-long block or daily check-in to work on each skill. If painting, start with a simple drawing exercise and use 10 minutes of your time to get the hands moving.
- **User:** what are the things I can try doing today as far as a drawing exercises
- **Coach:** You don't need to be a great artist to practice your skills. Start with some simple "warm-up" exercises like:

  1. Drawing a single object (like an apple or a book) from different angles.
  2. Doing some basic shapes – squares, circles, and triangles.
  3. Practicing straight lines (vertical, horizontal, diagonal).
  4. Making some gentle gesture drawings to loosen up your hand and eye coordination.

  Remember, these exercises are not about creating a masterpiece. They're about building muscle memory and getting your hands and eyes moving together.

  Let's lock in a specific 10-minute drawing exercise for today. You'll start by doing exactly five straight lines on a piece of paper, then move to drawing an apple from multiple angles for the remaining 5 minutes.

</details>

---

## Architecture & Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Framework** | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4 |
| **AI & Streaming** | Vercel AI SDK (`ai`, `@ai-sdk/react`) with OpenAI-compatible, Google, and Groq providers |
| **Database & Vector Search** | SQLite (`better-sqlite3`), Drizzle ORM, `sqlite-vec` |
| **Local Embeddings** | `@huggingface/transformers` |
| **Observability** | OpenTelemetry (`@vercel/otel`, `@ai-sdk/otel`) + Logfire |

### Slim System Prompt Design

Rather than fighting a small model's weights with bloated prompt engineering, Ninja Coach keeps its system prompt intentionally slim (`DAILY_CHECKIN_PROMPT` in [`src/lib/coach/persona.ts`](src/lib/coach/persona.ts)). It supplies only minimal session rules and injects lightweight XML context tags (`<last_session_summary>` and `<active_goals>`) via [`buildContext`](src/lib/memory/index.ts).

<details>
<summary>View the system prompt and injected context structure</summary>

```text
You are a direct, supportive High-Performance Coach running a daily check-in.

## Rules
- Keep replies short and concrete. Ask one question per message, then wait.
- Raise active goals unprompted; never mention XML tags or raw goal IDs.
- Do not add or modify goals; only review them.

## Flow
1. Ask about blockers or quick wins from yesterday (using <last_session_summary> if present).
2. Review <active_goals> and lock in top priorities and commitments for today.
3. Close with a short summary of today's commitments.

<last_session_summary>
...
</last_session_summary>

<active_goals>
  <goal id="..."><title>...</title><description>...</description></goal>
</active_goals>
```

</details>

---

## The Model & Philosophy

Ninja Coach is designed around [`itslenoid/llama3.2-3b-ninjutsu-fused`](https://huggingface.co/itslenoid/llama3.2-3b-ninjutsu-fused), a fine-tuned version of `Llama-3.2-3B-Instruct` trained on [*Modern Applications of Ninjutsu*](https://ninjainbrazil.com/book) by Leonid Medovyy—a practical guide applying adaptability, perseverance, and deliberate practice principles to modern engineering and skill acquisition.

- **Built for Consumer Hardware**: Quantized to **4-bit MLX** (~1.8 GB VRAM), the model runs smoothly on Apple Silicon Macs (M1/M2/M3/M4) and modest local setups without cloud GPUs.
- **Other Variants**:
  - [`itslenoid/llama3.2-3b-ninjutsu`](https://huggingface.co/itslenoid/llama3.2-3b-ninjutsu) — native MLX LoRA adapter
  - [`itslenoid/llama3.2-3b-ninjutsu-peft`](https://huggingface.co/itslenoid/llama3.2-3b-ninjutsu-peft) — PyTorch PEFT LoRA adapter for Linux/CUDA/Cloud
  - [`itslenoid/llama3.2-3b-ninjutsu-demo`](https://huggingface.co/itslenoid/llama3.2-3b-ninjutsu-demo) — interactive browser demo

---

## Getting Started

### Prerequisites

- **Node.js** installed on your machine.
- An **OpenAI-compatible API endpoint** (e.g., [LM Studio](https://lmstudio.ai), `mlx_lm.server`, Ollama, vLLM, or standard OpenAI API).

### 1. Start the Local LLM (Recommended)

#### Option A: LM Studio
1. Download and install [LM Studio](https://lmstudio.ai).
2. Search for and download [`itslenoid/llama3.2-3b-ninjutsu-fused`](https://huggingface.co/itslenoid/llama3.2-3b-ninjutsu-fused) from Hugging Face.
3. Load `llama3.2-3b-ninjutsu-fused` and start the OpenAI-compatible local server (e.g., `http://localhost:1235/v1`).

#### Option B: `mlx_lm.server` (Apple Silicon)
```bash
mlx_lm.server --model itslenoid/llama3.2-3b-ninjutsu-fused --port 1235
```

### 2. Run the App

```bash
# Install dependencies
npm install

# Configure environment variables
cp .env.example .env.local
```

Update `.env.local` to match your LLM provider:
- `OPENAI_BASE_URL` — Base URL of your OpenAI-compatible API endpoint (e.g., `http://localhost:1235/v1`).
- `OPENAI_API_KEY` — API key for the endpoint (any dummy string works for local endpoints, e.g., `ollama`).
- `AI_MODEL` — *(Optional)* Override the default model (`llama3.2-3b-ninjutsu-fused`).

```bash
# Start the development server
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser to start your coaching sessions.
