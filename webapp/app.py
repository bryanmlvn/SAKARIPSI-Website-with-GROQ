from flask import Flask, jsonify, render_template, request
import json
import os
import time
from pathlib import Path
from typing import Any, Dict

from groq import Groq
import torch
from transformers import BertForSequenceClassification, BertTokenizer

app = Flask(__name__)

BASE_DIR = Path(__file__).resolve().parent
MODEL_DIR = BASE_DIR.parent / "BERT" / "saved_model"

LABELS = {0: "positive", 1: "negative", 2: "neutral"}
MAX_LEN = 256
GROQ_MODEL = "llama-3.1-8b-instant"


def get_device() -> torch.device:
    if torch.backends.mps.is_available():
        return torch.device("mps")
    if torch.cuda.is_available():
        return torch.device("cuda")
    return torch.device("cpu")


device = get_device()
tokenizer = BertTokenizer.from_pretrained(MODEL_DIR)
model = BertForSequenceClassification.from_pretrained(MODEL_DIR)
model = model.to(device)
model.eval()


def build_llama_prompt(review: str, bert_result: str) -> str:
    return (
        "You are a sentiment explanation assistant. Return ONLY valid JSON. "
        "JSON schema: {\"explanation\": string, \"emphasized_token\": string}. "
        f"user review: {review}, BERT classified this as {bert_result}. "
        "what is the best explanation, emphasize the word (max 2 words) that decide the sentiment"
    )


def llama_explanation(review: str, bert_result: str) -> Dict[str, Any]:
    prompt = build_llama_prompt(review, bert_result)
    api_key = os.getenv("GROQ_API_KEY", "").strip()
    if not api_key:
        return {
            "explanation": "Explanation unavailable. GROQ_API_KEY not set.",
            "emphasized_token": "",
        }

    try:
        client = Groq(api_key=api_key)
        completion = client.chat.completions.create(
            model=GROQ_MODEL,
            messages=[{"role": "user", "content": prompt}],
            temperature=0.2,
        )
        content = (completion.choices[0].message.content or "{}").strip()
        parsed = json.loads(content)
        explanation = str(parsed.get("explanation", "")).strip()
        emphasized_token = str(parsed.get("emphasized_token", "")).strip()
        if not explanation:
            explanation = "Explanation unavailable."
        return {"explanation": explanation, "emphasized_token": emphasized_token}
    except Exception:
        return {
            "explanation": "Explanation unavailable.",
            "emphasized_token": "",
        }


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/predict", methods=["POST"])
def predict():
    payload = request.get_json(silent=True) or {}
    reviews = payload.get("reviews", [])
    if not isinstance(reviews, list) or not reviews:
        return jsonify({"error": "No reviews provided."}), 400

    results = []
    total_start = time.perf_counter()

    with torch.no_grad():
        for review in reviews:
            text = str(review).strip()
            if not text:
                continue
            start = time.perf_counter()
            encoding = tokenizer(
                text,
                add_special_tokens=True,
                max_length=MAX_LEN,
                padding="max_length",
                truncation=True,
                return_attention_mask=True,
                return_tensors="pt",
            )
            input_ids = encoding["input_ids"].to(device)
            attention_mask = encoding["attention_mask"].to(device)
            outputs = model(input_ids=input_ids, attention_mask=attention_mask)
            logits = outputs.logits
            probs = torch.softmax(logits, dim=1).cpu().numpy()[0]
            pred_id = int(torch.argmax(logits, dim=1).cpu().item())
            elapsed = time.perf_counter() - start

            label = LABELS.get(pred_id, "neutral")

            results.append(
                {
                    "review": text,
                    "label": label,
                    "confidence": float(probs[pred_id]),
                    "time": round(elapsed, 3),
                }
            )

    total_time = time.perf_counter() - total_start
    counts = {"positive": 0, "neutral": 0, "negative": 0}
    for item in results:
        counts[item["label"]] += 1

    return jsonify(
        {
            "total_time": round(total_time, 3),
            "counts": counts,
            "results": results,
        }
    )


@app.route("/explain", methods=["POST"])
def explain():
    payload = request.get_json(silent=True) or {}
    review = str(payload.get("review", "")).strip()
    label = str(payload.get("label", "")).strip().lower()
    if not review or label not in LABELS.values():
        return jsonify({"error": "Invalid payload."}), 400

    start = time.perf_counter()
    llama = llama_explanation(review, label)
    elapsed = time.perf_counter() - start
    return jsonify(
        {
            **llama,
            "llama_time": round(elapsed, 3),
        }
    )


if __name__ == "__main__":
    app.run(debug=True)
