import type { PcHardware } from "./pc-runtime"

export const modelCategories = ["chat", "code", "uncensored", "image", "video"] as const
export type ModelCategory = typeof modelCategories[number]
export type ModelCard = {
  id: string
  name: string
  category: ModelCategory
  author: string
  format: string
  license: string
  runtime: "llama.cpp" | "ComfyUI"
  ram: number
  vram: number
  disk: number
  source: string
  files: string
  setup?: string
  summary: [string, string]
  caveat: [string, string]
}

const hf = "https://huggingface.co/"
const wanDocs = "https://comfyanonymous.github.io/ComfyUI_examples/wan/"
export const offlineModels: readonly ModelCard[] = [
  {
    id: "qwen3-17", name: "Qwen3 1.7B", category: "chat", author: "Qwen", format: "GGUF · Q8_0",
    license: "Apache 2.0", runtime: "llama.cpp", ram: 4, vram: 3, disk: 3,
    source: hf + "Qwen/Qwen3-1.7B-GGUF", files: hf + "Qwen/Qwen3-1.7B-GGUF/tree/main",
    summary: ["Short questions, everyday chat and simple summaries.", "Короткие вопросы, обычный чат и простые сводки."],
    caveat: ["Lowest memory option; weaker on long or complex tasks.", "Самый лёгкий вариант, слабее на длинных и сложных задачах."],
  },
  {
    id: "qwen3-4", name: "Qwen3 4B", category: "chat", author: "Qwen", format: "GGUF · Q4_K_M",
    license: "Apache 2.0", runtime: "llama.cpp", ram: 5, vram: 4, disk: 4,
    source: hf + "Qwen/Qwen3-4B-GGUF", files: hf + "Qwen/Qwen3-4B-GGUF/tree/main",
    summary: ["More capable general chat and drafting without a large download.", "Более гибкий вариант для чата и черновиков без большого скачивания."],
    caveat: ["Long context and reasoning increase memory use and latency.", "Длинный контекст и режим рассуждения требуют больше памяти и времени."],
  },
  {
    id: "qwen25-coder-7", name: "Qwen2.5-Coder 7B Instruct", category: "code", author: "Qwen", format: "GGUF · Q4_K_M",
    license: "Apache 2.0", runtime: "llama.cpp", ram: 8, vram: 6, disk: 7,
    source: hf + "Qwen/Qwen2.5-Coder-7B-Instruct-GGUF", files: hf + "Qwen/Qwen2.5-Coder-7B-Instruct-GGUF/tree/main",
    summary: ["Code explanations, small refactors and test drafts.", "Разбор кода, небольшие правки и черновики тестов."],
    caveat: ["Download every part of the selected split GGUF. Agent tools depend on your runtime and template; verify tool calls before use.", "Скачай все части выбранного GGUF. Инструменты агента зависят от среды и шаблона: проверь вызовы отдельно."],
  },
  {
    id: "dolphin-8", name: "Dolphin 3.0 Llama 3.1 8B", category: "uncensored", author: "Cognitive Computations", format: "GGUF · Q4_K_M",
    license: "Llama 3.1 Community License", runtime: "llama.cpp", ram: 8, vram: 7, disk: 7,
    source: hf + "dphn/Dolphin3.0-Llama3.1-8B-GGUF", files: hf + "dphn/Dolphin3.0-Llama3.1-8B-GGUF/tree/main",
    summary: ["A community fine-tune described by its author as having fewer refusals.", "Дообученная модель сообщества, которую автор описывает как менее склонную отказывать."],
    caveat: ["Author description, not a measured ranking or a guarantee. Base-model license and usage conditions still apply.", "Это описание автора, не измеренный рейтинг или гарантия. Условия лицензии базовой модели сохраняются."],
  },
  {
    id: "sdxl", name: "Stable Diffusion XL 1.0 Base", category: "image", author: "Stability AI", format: "SDXL base · safetensors",
    license: "CreativeML Open RAIL++-M", runtime: "ComfyUI", ram: 8, vram: 8, disk: 10,
    source: hf + "stabilityai/stable-diffusion-xl-base-1.0", files: hf + "stabilityai/stable-diffusion-xl-base-1.0/blob/main/sd_xl_base_1.0.safetensors",
    setup: "https://comfyanonymous.github.io/ComfyUI_examples/sdxl/",
    summary: ["Image generation with the standard base checkpoint; start with one 1024 px image.", "Генерация изображений с базовым чекпойнтом; начни с одного изображения около 1024 px."],
    caveat: ["ComfyUI is separate from AgentLink. The refiner, add-ons and output files consume extra space.", "ComfyUI устанавливается отдельно. Refiner, дополнения и готовые изображения занимают дополнительное место."],
  },
  {
    id: "wan-13", name: "Wan2.1 T2V 1.3B", category: "video", author: "Wan Team · Comfy Org packaging", format: "fp16 diffusion · FP8 text encoder · VAE",
    license: "Apache 2.0 (Wan weights)", runtime: "ComfyUI", ram: 12, vram: 10, disk: 15,
    source: "https://github.com/Wan-Video/Wan2.1", files: hf + "Comfy-Org/Wan-2.1/tree/main/split_files",
    setup: wanDocs,
    summary: ["Short text-to-video clips. Try 480p and a few seconds first.", "Короткие ролики по тексту. Начни с 480p и нескольких секунд."],
    caveat: ["The workflow needs the diffusion model, UMT5 text encoder and Wan VAE. Frames and exports can consume substantial additional space.", "Для workflow нужны модель, кодировщик UMT5 и Wan VAE. Кадры и экспорт требуют дополнительного места."],
  },
]

const GiB = 1024 ** 3
const valid = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0
export type FreeHardware = { ram: number | null; vram: number | null; disk: number | null }
export function catalogHardware(hardware: PcHardware | null): FreeHardware {
  const values = hardware?.gpu?.flatMap((gpu) => valid(gpu.memoryTotalMiB) && valid(gpu.memoryUsedMiB) && gpu.memoryTotalMiB > 0
    ? [Math.max(0, gpu.memoryTotalMiB - gpu.memoryUsedMiB) / 1024] : []) ?? []
  return {
    ram: valid(hardware?.memory?.availableBytes) ? hardware.memory.availableBytes / GiB : null,
    vram: values.length ? Math.max(...values) : null,
    disk: valid(hardware?.storage?.availableBytes) ? hardware.storage.availableBytes / GiB : null,
  }
}
export type CatalogFit = "estimated" | "cpu" | "tight" | "unknown" | "low"
export function estimateFit(model: ModelCard, free: FreeHardware): CatalogFit {
  if (
    (free.ram !== null && free.ram < model.ram) ||
    (free.disk !== null && free.disk < model.disk) ||
    (model.runtime === "ComfyUI" && free.vram !== null && free.vram < model.vram)
  ) return "low"
  if (free.ram === null || free.disk === null || (model.runtime === "ComfyUI" && free.vram === null)) return "unknown"
  if (free.ram - model.ram < 1 || free.disk - model.disk < 1) return "tight"
  if (model.runtime === "llama.cpp" && (free.vram === null || free.vram < model.vram)) return "cpu"
  return free.vram !== null && free.vram - model.vram < 0.5 ? "tight" : "estimated"
}
