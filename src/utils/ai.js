import { GoogleGenerativeAI } from "@google/generative-ai";

export const categorizeBookmark = async (text, apiKey, modelName = "gemini-1.5-flash", onStatus = () => { }) => {
    if (!apiKey) return { status: 'FATAL', error: 'No API Key provided' };

    const genAI = new GoogleGenerativeAI(apiKey);

    const prompt = `
      Analyze the following tweet text and provide a structured classification.
      Return ONLY a raw JSON object (no markdown formatting) with the following keys:
      - category: A single main category in Japanese (e.g., "テクノロジー", "アート", "ニュース", "ユーモア", "生活", "その他").
      - tags: An array of up to 5 relevant tags (strings). Translate general terms to Japanese (e.g., "Router" -> "ルーター"), but KEEP proper nouns, product names, and site names in their original language (e.g., "INTERNET Watch", "Gemini", "iPhone").
      - summary: A very brief summary in Japanese (max 50 chars).

      Tweet: "${text.slice(0, 1000)}"
    `;

    const tryGenerate = async (mName) => {
        // Add timeout to prevent hanging
        const model = genAI.getGenerativeModel({ model: mName }, { timeout: 15000 });
        const result = await model.generateContent(prompt);
        const response = await result.response;
        const textResponse = response.text();
        const jsonString = textResponse.replace(/```json/g, '').replace(/```/g, '').trim();
        return JSON.parse(jsonString);
    };

    try {
        onStatus(`Using ${modelName}...`);
        return await tryGenerate(modelName);
    } catch (e) {
        const msg = e.message || '';

        // 1. Rate Limit (429)
        if (msg.includes('429')) {
            let waitTime = 60000; // Default 60s
            const match = msg.match(/Please retry in ([0-9.]+)s/);
            if (match && match[1]) {
                waitTime = Math.ceil(parseFloat(match[1]) * 1000) + 2000; // Add 2s buffer
            }
            return { status: 'RATE_LIMIT', waitTime, error: msg };
        }

        // 2. Fatal Errors (401 Auth, 404 Not Found, 403 Forbidden)
        if (msg.includes('401') || msg.includes('API key not valid')) {
            return { status: 'FATAL', error: '401 Invalid API Key' };
        }
        if (msg.includes('404') || msg.includes('not found')) {
            return { status: 'FATAL', error: `404 Model Not Found: ${modelName}` };
        }
        if (msg.includes('403')) {
            return { status: 'FATAL', error: '403 Forbidden (Check API Key scope)' };
        }

        // 3. Safety / Content Errors (Skip these)
        if (msg.includes('SAFETY') || msg.includes('blocked')) {
            return { status: 'SKIP', error: 'Safety Filter Blocked' };
        }

        // Default: Treat unknown errors as SKIP
        console.warn(`AI Analysis failed (${modelName}):`, msg);
        return { status: 'SKIP', error: `Error: ${msg.slice(0, 20)}...` };
    }
};

export const listAvailableModels = async (apiKey) => {
    if (!apiKey) return "No API Key";
    try {
        const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`);
        const data = await response.json();
        if (data.models) {
            return data.models.map(m => m.name.replace('models/', '')).join(', ');
        }
        return "No models found or error: " + JSON.stringify(data);
    } catch (e) {
        return "Error listing models: " + e.message;
    }
};

export const translateTags = async (tags, apiKey, modelName = "gemini-1.5-flash", onProgress) => {
    if (!apiKey || tags.length === 0) return {};

    const genAI = new GoogleGenerativeAI(apiKey);
    const model = genAI.getGenerativeModel({ model: modelName });

    // Chunk tags to avoid hitting token limits or timeouts
    const CHUNK_SIZE = 50;
    const chunks = [];
    for (let i = 0; i < tags.length; i += CHUNK_SIZE) {
        chunks.push(tags.slice(i, i + CHUNK_SIZE));
    }

    let allTranslations = {};
    let processedCount = 0;

    for (const chunk of chunks) {
        const prompt = `
          Translate the following list of tags to Japanese, following these rules:
          1. Translate general nouns (e.g., "Router" -> "ルーター", "Technology" -> "テクノロジー").
          2. Translate proper nouns, product names, and game titles into their common Japanese equivalents (e.g., "YuGiOh" -> "遊戯王", "Honkai Star Rail" -> "崩壊：スターレイル", "iPhone" -> "iPhone").
          3. Only keep English if it is standard to use English in Japan (e.g., "JavaScript", "Python").
          4. Return ONLY a raw JSON object where keys are the original tags and values are the translated tags.

          Tags: ${JSON.stringify(chunk)}
        `;

        try {
            const result = await model.generateContent(prompt);
            const response = await result.response;
            const textResponse = response.text();
            const jsonString = textResponse.replace(/```json/g, '').replace(/```/g, '').trim();
            const chunkResult = JSON.parse(jsonString);
            Object.assign(allTranslations, chunkResult);
        } catch (e) {
            console.error("Tag translation chunk failed:", e);
            // Continue to next chunk even if one fails
        }

        processedCount += chunk.length;
        if (onProgress) onProgress(processedCount, tags.length);
    }

    return allTranslations;
};
