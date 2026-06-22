const textarea = document.getElementById("reviews-input");
const csvInput = document.getElementById("csv-input");
const uploadBtn = document.getElementById("upload-btn");
const uploadWrap = document.querySelector(".upload");
const uploadName = document.getElementById("upload-name");
const clearUploadBtn = document.getElementById("clear-upload");
const analyzeBtn = document.getElementById("analyze-btn");
const progressWrap = document.getElementById("analyze-progress");
const progressBar = document.getElementById("progress-bar");
const progressLabel = document.getElementById("progress-label");
const resultsSection = document.getElementById("results");
const cardsContainer = document.getElementById("results-cards");
const summaryTime = document.getElementById("summary-time");
const pctPositive = document.getElementById("pct-positive");
const pctNeutral = document.getElementById("pct-neutral");
const pctNegative = document.getElementById("pct-negative");
const barPositive = document.getElementById("bar-positive");
const barNeutral = document.getElementById("bar-neutral");
const barNegative = document.getElementById("bar-negative");
const downloadBtn = document.getElementById("download-csv");
const paginationWrap = document.getElementById("results-pagination");
const rowsPerPageSelect = document.getElementById("rows-per-page");
const prevPageBtn = document.getElementById("page-prev");
const nextPageBtn = document.getElementById("page-next");
const pageNumbersWrap = document.getElementById("page-numbers");
const textareaCount = document.getElementById("textarea-count");
const textareaError = document.getElementById("textarea-error");

let uploadedReviews = [];
let uploadError = "";
let currentRunId = 0;
let explainControllers = [];
let predictController = null;
let llamaTotal = 0;
let llamaDone = 0;
let latestAnalysis = null;
let progressTimerId = null;
let progressResetTimerId = null;
let progressRunId = 0;
let progressDurationMs = 0;
let progressStartMs = 0;
let currentPage = 1;
let rowsPerPage = 10;

const SHOW_UPLOAD_CSV = true;
const SHOW_CONFIDENCE_SCORE = true;
const SHOW_DOWNLOAD_CSV_BUTTON = true;
const MAX_INPUT_CHARS = 1000;
const MAX_CSV_REVIEWS = 2000;
const CSV_HEADER_CANDIDATES = ["review", "reviews", "text", "data"];
const PROGRESS_VISIBLE_MIN = 0.5;

const getLines = () =>
  textarea.value
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

const updateAnalyzeState = () => {
  const hasInput = getLines().length > 0 || uploadedReviews.length > 0;
  analyzeBtn.disabled = !hasInput && !analyzeBtn.classList.contains("btn--loading");
};

const setTextareaError = (message) => {
  if (!textareaError) {
    return;
  }
  textareaError.textContent = message;
  textareaError.classList.toggle("is-visible", Boolean(message));
};

const updateTextareaCount = () => {
  if (!textareaCount) {
    return 0;
  }
  const count = textarea.value.length;
  textareaCount.textContent = `${count} / ${MAX_INPUT_CHARS}`;
  textareaCount.classList.toggle("is-over", count > MAX_INPUT_CHARS);
  return count;
};

const updateDownloadState = () => {
  if (!downloadBtn) {
    return;
  }
  if (!SHOW_DOWNLOAD_CSV_BUTTON) {
    downloadBtn.style.display = "none";
    return;
  }
  downloadBtn.style.display = "";
  downloadBtn.disabled = !latestAnalysis;
};

const updatePaginationVisibility = (hasResults) => {
  if (!paginationWrap) {
    return;
  }
  paginationWrap.classList.toggle("is-visible", hasResults);
};

const updateTextareaState = () => {
  const hasFile = Boolean(csvInput.files && csvInput.files.length > 0);
  const shouldDisable = hasFile || uploadedReviews.length > 0;
  textarea.disabled = shouldDisable;
  if (shouldDisable) {
    textarea.value = "";
    updateTextareaCount();
    setTextareaError("");
  }
};

const updateClearUploadState = () => {
  if (!clearUploadBtn) {
    return;
  }
  const hasFile = Boolean(csvInput.files && csvInput.files.length > 0);
  clearUploadBtn.classList.toggle("is-visible", hasFile);
};

const updateUploadVisibility = () => {
  if (!uploadWrap) {
    return;
  }
  uploadWrap.classList.toggle("is-hidden", !SHOW_UPLOAD_CSV);
  if (!SHOW_UPLOAD_CSV) {
    if (csvInput) {
      csvInput.value = "";
      csvInput.disabled = true;
    }
    if (uploadBtn) {
      uploadBtn.disabled = true;
    }
    if (uploadName) {
      uploadName.textContent = "";
    }
    if (clearUploadBtn) {
      clearUploadBtn.classList.remove("is-visible");
    }
    uploadedReviews = [];
    setUploadError("");
    updateTextareaState();
    updateAnalyzeState();
    return;
  }
  if (csvInput) {
    csvInput.disabled = false;
  }
  if (uploadBtn) {
    uploadBtn.disabled = false;
  }
  updateClearUploadState();
};

const setProgress = (value) => {
  if (!progressBar) {
    return;
  }
  progressBar.style.width = `${value}%`;
};

const stopProgressTimer = () => {
  if (progressTimerId) {
    window.cancelAnimationFrame(progressTimerId);
    progressTimerId = null;
  }
  if (progressResetTimerId) {
    window.clearTimeout(progressResetTimerId);
    progressResetTimerId = null;
  }
};

const startTimedProgress = (label, durationSeconds, runId) => {
  if (!progressWrap || !progressBar || !progressLabel) {
    return;
  }
  stopProgressTimer();
  progressRunId = runId;
  progressDurationMs = Math.max(durationSeconds, 0.05) * 1000;
  progressStartMs = performance.now();
  progressLabel.textContent = label;
  progressWrap.classList.add("is-visible");
  setProgress(0);

  const tick = (now) => {
    if (runId !== currentRunId || progressRunId !== runId) {
      return;
    }
    const elapsed = now - progressStartMs;
    const ratio = Math.min(elapsed / progressDurationMs, 1);
    const value = Math.min(90, ratio * 90);
    setProgress(value);
    if (ratio < 1) {
      progressTimerId = window.requestAnimationFrame(tick);
    }
  };

  progressTimerId = window.requestAnimationFrame(tick);
};

const hideProgress = () => {
  if (!progressWrap || !progressBar) {
    return;
  }
  stopProgressTimer();
  progressWrap.classList.remove("is-visible");
  setProgress(0);
};

const completeProgress = () => {
  if (!progressWrap || !progressBar || !progressLabel) {
    return;
  }
  stopProgressTimer();
  progressLabel.textContent = "Finishing up...";
  setProgress(100);
  window.setTimeout(() => {
    progressWrap.classList.remove("is-visible");
    setProgress(0);
  }, 400);
};

const bumpProgressToComplete = (runId) => {
  if (!progressWrap || !progressBar || runId !== currentRunId) {
    return;
  }
  stopProgressTimer();
  setProgress(100);
};

const resetAnalyzingState = () => {
  analyzeBtn.classList.remove("btn--loading");
  analyzeBtn.querySelector(".btn__label").textContent = "Analyze";
  updateAnalyzeState();
};

const finalizeLlamaProgress = (runId) => {
  if (runId !== currentRunId) {
    return;
  }
  if (llamaDone >= llamaTotal) {
    bumpProgressToComplete(runId);
    progressResetTimerId = window.setTimeout(() => {
      if (runId !== currentRunId) {
        return;
      }
      completeProgress();
    }, 200);
    resetAnalyzingState();
  }
};

const cancelAll = () => {
  currentRunId += 1;
  if (predictController) {
    predictController.abort();
    predictController = null;
  }
  explainControllers.forEach((controller) => controller.abort());
  explainControllers = [];
  stopProgressTimer();
  const inProgressTexts = document.querySelectorAll(".card__explanation .explanation__text");
  inProgressTexts.forEach((textEl) => {
    const explanationEl = textEl.closest(".card__explanation");
    if (!explanationEl) {
      return;
    }
    explanationEl.textContent = "Explanation generation stopped.";
  });
  hideProgress();
  resetAnalyzingState();
};

const setUploadError = (message) => {
  uploadError = message;
  const errorEl = document.getElementById("upload-error");
  if (errorEl) {
    errorEl.textContent = message;
    errorEl.classList.toggle("is-visible", Boolean(message));
  }
};

const getTotalReviewChars = (reviews) =>
  reviews.reduce((total, review) => total + String(review || "").length, 0);

const setDistribution = (counts) => {
  const total = counts.positive + counts.neutral + counts.negative;
  const toPct = (value) => (total === 0 ? 0 : Math.round((value / total) * 100));
  const positivePct = toPct(counts.positive);
  const neutralPct = toPct(counts.neutral);
  const negativePct = toPct(counts.negative);

  pctPositive.textContent = `${positivePct}%`;
  pctNeutral.textContent = `${neutralPct}%`;
  pctNegative.textContent = `${negativePct}%`;

  barPositive.style.width = `${positivePct}%`;
  barNeutral.style.width = `${neutralPct}%`;
  barNegative.style.width = `${negativePct}%`;
};

const clearResults = () => {
  summaryTime.textContent = "--";
  setDistribution({ positive: 0, neutral: 0, negative: 0 });
  cardsContainer.innerHTML = "";
  resultsSection.classList.remove("is-visible");
  latestAnalysis = null;
  updatePaginationVisibility(false);
  updateDownloadState();
};

const renderCards = (items, startIndex) => {
  cardsContainer.innerHTML = "";
  items.forEach((item, index) => {
    const absoluteIndex = startIndex + index;
    const hasExplanation = Boolean(item.explanation_html);
    const explanationHtml = hasExplanation
      ? item.explanation_html
      : "<span class=\"explanation__spinner\" aria-hidden=\"true\"></span><span class=\"explanation__text\">Generating explanation...</span>";
    const llamaTime =
      typeof item.llama_time === "string"
        ? item.llama_time
        : item.llama_time
          ? Number(item.llama_time).toFixed(2)
          : "--";
    const card = document.createElement("article");
    card.className = "card";
    card.style.animationDelay = `${index * 0.08}s`;
    card.dataset.cardIndex = String(absoluteIndex);
    card.innerHTML = `
      <div class="card__section card__section--review">
        <div class="card__section-header">
          <span class="card__label">User Review</span>
          <span class="card__time">
            BERT time: ${item.time}s | LLaMA time: <span id="llama-time-${absoluteIndex}">${llamaTime === "--" ? "--" : `${llamaTime}s`}</span>
          </span>
        </div>
        <p class="card__review">${item.review}</p>
      </div>
        <div class="card__section card__section--bert">
          <span class="card__label">BERT Result</span>
          <div class="card__row">
            <span class="pill pill--${item.className}">${item.label}</span>
            ${
              SHOW_CONFIDENCE_SCORE
                ? `<span class="card__confidence">Confidence: ${(item.confidence * 100).toFixed(1)}%</span>`
                : ""
            }
          </div>
        </div>
      <div class="card__section card__section--llama">
        <span class="card__label">Explanation</span>
        <p class="card__explanation" id="explanation-${absoluteIndex}">${explanationHtml}</p>
      </div>
    `;
    cardsContainer.appendChild(card);
  });
};

const scrollToResultsTop = () => {
  const target = cardsContainer || resultsSection;
  if (!target) {
    return;
  }
  target.scrollIntoView({ behavior: "smooth", block: "start" });
};

const getTotalPages = () => {
  if (!latestAnalysis) {
    return 1;
  }
  return Math.max(1, Math.ceil(latestAnalysis.results.length / rowsPerPage));
};

const renderPageButtons = () => {
  if (!pageNumbersWrap || !latestAnalysis) {
    return;
  }
  const totalPages = getTotalPages();
  const pages = new Set([1, totalPages, currentPage - 1, currentPage, currentPage + 1]);
  const pageList = Array.from(pages)
    .filter((page) => page >= 1 && page <= totalPages)
    .sort((a, b) => a - b);

  pageNumbersWrap.innerHTML = "";
  let lastRendered = 0;
  pageList.forEach((page) => {
    if (page - lastRendered > 1) {
      const ellipsis = document.createElement("span");
      ellipsis.className = "page-ellipsis";
      ellipsis.textContent = "..";
      pageNumbersWrap.appendChild(ellipsis);
    }
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "page-btn";
    if (page === currentPage) {
      btn.classList.add("is-active");
    }
    btn.textContent = String(page);
    btn.addEventListener("click", () => {
      if (page === currentPage) {
        return;
      }
      currentPage = page;
      renderResultsPage();
      scrollToResultsTop();
    });
    pageNumbersWrap.appendChild(btn);
    lastRendered = page;
  });

  if (prevPageBtn) {
    prevPageBtn.disabled = currentPage <= 1;
  }
  if (nextPageBtn) {
    nextPageBtn.disabled = currentPage >= totalPages;
  }
};

const renderResultsPage = () => {
  if (!latestAnalysis) {
    return;
  }
  const totalPages = getTotalPages();
  currentPage = Math.min(currentPage, totalPages);
  const startIndex = (currentPage - 1) * rowsPerPage;
  const endIndex = startIndex + rowsPerPage;
  const pageItems = latestAnalysis.results.slice(startIndex, endIndex);
  renderCards(pageItems, startIndex);
  renderPageButtons();
  updatePaginationVisibility(latestAnalysis.results.length > 0);
};

const updateRowsPerPage = (value) => {
  rowsPerPage = Number(value) || 10;
  currentPage = 1;
  renderResultsPage();
  scrollToResultsTop();
};

const normalizeLabel = (label) => label.toLowerCase();

const formatExplanation = (text, token) => {
  if (!token) {
    return text;
  }
  const escapedToken = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`\\b${escapedToken}\\b`, "i");
  if (!regex.test(text)) {
    return `${text} <strong>${token}</strong>`;
  }
  return text.replace(regex, (match) => `<strong>${match}</strong>`);
};

const fetchExplanations = (items, runId) => {
  const concurrencyLimit = 2;
  let nextIndex = 0;
  let activeCount = 0;
  llamaTotal = items.length;
  llamaDone = 0;

  if (llamaTotal === 0) {
    finalizeLlamaProgress(runId);
    return;
  }

  const launchNext = () => {
    if (runId !== currentRunId) {
      return;
    }

    while (activeCount < concurrencyLimit && nextIndex < items.length) {
      const index = nextIndex;
      const item = items[index];
      nextIndex += 1;
      activeCount += 1;

      const controller = new AbortController();
      explainControllers.push(controller);

      fetch("/explain", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          review: item.review,
          label: item.label,
        }),
        signal: controller.signal,
      })
        .then((response) => {
          if (!response.ok) {
            throw new Error("Explanation failed.");
          }
          return response.json();
        })
        .then((data) => {
          if (runId !== currentRunId) {
            return;
          }
          const plainText = data.explanation || "";
          const formatted = formatExplanation(plainText, data.emphasized_token || "");
          item.explanation_html = formatted || "Explanation unavailable.";
          item.explanation_text = plainText || "Explanation unavailable.";
          item.llama_time = Number(data.llama_time || 0).toFixed(2);
          const explanationEl = document.getElementById(`explanation-${index}`);
          if (explanationEl) {
            explanationEl.innerHTML = item.explanation_html;
          }
          const llamaTimeEl = document.getElementById(`llama-time-${index}`);
          if (llamaTimeEl) {
            llamaTimeEl.textContent = `${item.llama_time}s`;
          }
        })
        .catch((error) => {
          if (controller.signal.aborted || runId !== currentRunId) {
            return;
          }
          if (error && error.name === "AbortError") {
            return;
          }
          item.explanation_html = "Explanation unavailable.";
          item.explanation_text = "Explanation unavailable.";
          item.llama_time = "--";
          const explanationEl = document.getElementById(`explanation-${index}`);
          if (explanationEl) {
            explanationEl.textContent = "Explanation unavailable.";
          }
          const llamaTimeEl = document.getElementById(`llama-time-${index}`);
          if (llamaTimeEl) {
            llamaTimeEl.textContent = "--";
          }
        })
        .finally(() => {
          explainControllers = explainControllers.filter((itemController) => itemController !== controller);
          activeCount -= 1;
          llamaDone += 1;
          finalizeLlamaProgress(runId);
          launchNext();
        });
    }
  };

  launchNext();
};

const showResults = (analysis, runId) => {
  latestAnalysis = analysis;
  updateDownloadState();
  summaryTime.textContent = `${analysis.total_time.toFixed(2)}s`;
  setDistribution(analysis.counts);
  currentPage = 1;
  renderResultsPage();
  resultsSection.classList.add("is-visible");
  resultsSection.scrollIntoView({ behavior: "smooth", block: "start" });
  fetchExplanations(analysis.results, runId);
};

const escapeCsvValue = (value) => {
  const text = String(value ?? "");
  if (/[",\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
};

const CSV_STATS_ROW_REGEX = /^(total\s*reviews|positive\s*%|neutral\s*%|negative\s*%)(\s*[,:\-]?\s*\d+(?:\.\d+)?%?)?\s*$/i;

const shouldExcludeCsvRow = (review) => {
  const text = String(review ?? "").trim();
  return CSV_STATS_ROW_REGEX.test(text);
};

const buildResultsCsv = (analysis) => {
  const lines = [["Review", "Label", "Confidence", "Explanation"]];

  analysis.results.forEach((item, index) => {
    if (shouldExcludeCsvRow(item.review)) {
      return;
    }
    const explanationText = item.explanation_text || "";
    lines.push([
      item.review,
      item.label,
      `${(item.confidence * 100).toFixed(1)}%`,
      explanationText,
    ]);
  });

  return lines
    .map((row) => row.map(escapeCsvValue).join(","))
    .join("\n");
};

const downloadCsv = () => {
  if (!latestAnalysis) {
    return;
  }
  const csvContent = buildResultsCsv(latestAnalysis);
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  link.href = url;
  link.download = `sentiment-results-${timestamp}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

uploadBtn.addEventListener("click", () => csvInput.click());

if (downloadBtn) {
  downloadBtn.addEventListener("click", downloadCsv);
}

if (rowsPerPageSelect) {
  rowsPerPageSelect.addEventListener("change", (event) => {
    updateRowsPerPage(event.target.value);
  });
}

if (prevPageBtn) {
  prevPageBtn.addEventListener("click", () => {
    if (currentPage <= 1) {
      return;
    }
    currentPage -= 1;
    renderResultsPage();
    scrollToResultsTop();
  });
}

if (nextPageBtn) {
  nextPageBtn.addEventListener("click", () => {
    const totalPages = getTotalPages();
    if (currentPage >= totalPages) {
      return;
    }
    currentPage += 1;
    renderResultsPage();
    scrollToResultsTop();
  });
}

const splitCsvLine = (line) => {
  const result = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (char === "," && !inQuotes) {
      result.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  result.push(current);
  return result.map((value) => value.trim());
};

const parseCsvReviews = (text) => {
  const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (!lines.length) {
    return { reviews: [], error: "CSV file is empty." };
  }

  const header = splitCsvLine(lines[0]).map((value) => value.toLowerCase());
  const headerIndex = CSV_HEADER_CANDIDATES.findIndex((name) => header.includes(name));
  const hasRecognizedHeader = headerIndex >= 0;
  const startIndex = hasRecognizedHeader ? 1 : 0;
  const headerName = hasRecognizedHeader ? CSV_HEADER_CANDIDATES[headerIndex] : "";
  const indexToUse = hasRecognizedHeader ? header.indexOf(headerName) : 0;

  const reviews = lines
    .slice(startIndex)
    .map((line) => {
      const columns = splitCsvLine(line);
      return (columns[indexToUse] || "").replace(/^"|"$/g, "").trim();
    })
    .filter((line) => line.length > 0);

  if (!reviews.length) {
    return { reviews: [], error: "No review text found in the CSV." };
  }

  if (reviews.length > MAX_CSV_REVIEWS) {
    return {
      reviews: [],
      error: `CSV contains ${reviews.length} reviews. Limit is ${MAX_CSV_REVIEWS}.`,
    };
  }

  const totalChars = getTotalReviewChars(reviews);
  if (totalChars > MAX_INPUT_CHARS) {
    return {
      reviews: [],
      error: `CSV review text is ${totalChars} characters. Limit is ${MAX_INPUT_CHARS}.`,
    };
  }

  return { reviews, error: "" };
};

csvInput.addEventListener("change", (event) => {
  const file = event.target.files[0];
  uploadName.textContent = file ? file.name : "No file selected";
  uploadedReviews = [];
  setUploadError("");
  updateTextareaState();
  updateClearUploadState();
  if (!file) {
    updateAnalyzeState();
    return;
  }
  const reader = new FileReader();
  reader.onload = (loadEvent) => {
    const content = String(loadEvent.target.result || "");
    const parsed = parseCsvReviews(content);
    uploadedReviews = parsed.reviews;
    if (parsed.error) {
      setUploadError(parsed.error);
    }
    updateTextareaState();
    updateAnalyzeState();
  };
  reader.onerror = () => {
    setUploadError("Unable to read the CSV file.");
    uploadedReviews = [];
    updateTextareaState();
    updateAnalyzeState();
  };
  reader.readAsText(file);
});

clearUploadBtn.addEventListener("click", () => {
  csvInput.value = "";
  uploadName.textContent = "No file selected";
  uploadedReviews = [];
  setUploadError("");
  updateTextareaState();
  updateAnalyzeState();
  updateClearUploadState();
});

textarea.addEventListener("input", () => {
  const count = updateTextareaCount();
  if (count > MAX_INPUT_CHARS) {
    setTextareaError(`Text input is ${count} characters. Limit is ${MAX_INPUT_CHARS}.`);
  } else {
    setTextareaError("");
  }
  updateAnalyzeState();
});

analyzeBtn.addEventListener("click", () => {
  if (analyzeBtn.classList.contains("btn--loading")) {
    cancelAll();
    return;
  }

  if (analyzeBtn.disabled) {
    return;
  }

  const textareaChars = textarea.value.length;
  if (textareaChars > MAX_INPUT_CHARS) {
    setTextareaError(`Text input is ${textareaChars} characters. Limit is ${MAX_INPUT_CHARS}.`);
    return;
  }

  currentRunId += 1;
  explainControllers.forEach((controller) => controller.abort());
  explainControllers = [];
  clearResults();

  analyzeBtn.classList.add("btn--loading");
  analyzeBtn.querySelector(".btn__label").textContent = "Analyzing";

  const reviews = getLines();
  const payload = {
    reviews: reviews.length ? reviews : uploadedReviews,
  };
  const reviewCount = payload.reviews.length;
  const bertDuration = Math.max(PROGRESS_VISIBLE_MIN, (reviewCount * 55) / 2000);
  const llamaDuration = Math.max(PROGRESS_VISIBLE_MIN, reviewCount * 6);
  startTimedProgress("Analyzing reviews...", bertDuration, currentRunId);

  predictController = new AbortController();
  fetch("/predict", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: predictController.signal,
  })
    .then((response) => {
      if (!response.ok) {
        throw new Error("Prediction failed.");
      }
      return response.json();
    })
    .then((data) => {
      const runId = currentRunId;
      if (runId !== currentRunId) {
        return;
      }
      const normalized = data.results.map((item) => ({
        ...item,
        className: normalizeLabel(item.label),
      }));
      showResults({
        total_time: data.total_time,
        counts: data.counts,
        results: normalized,
      }, runId);
      bumpProgressToComplete(runId);
      progressResetTimerId = window.setTimeout(() => {
        if (runId !== currentRunId) {
          return;
        }
        startTimedProgress("Generating explanations...", llamaDuration, runId);
      }, 200);
    })
    .catch((error) => {
      if (error && error.name === "AbortError") {
        return;
      }
      alert("Prediction failed. Please try again.");
      hideProgress();
      resetAnalyzingState();
    })
    .finally(() => {
      predictController = null;
    });
});

updateAnalyzeState();
updateTextareaState();
updateClearUploadState();
updateTextareaCount();
updateDownloadState();
updateUploadVisibility();
