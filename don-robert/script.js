const config = window.DON_ROBERT_CONFIG || {};
const form = document.querySelector("#tribute-form");
const status = document.querySelector("#form-status");
const typeInput = document.querySelector("#tribute-type");
const fileInput = document.querySelector("#photo-file");

function setText(id, value) {
  const element = document.querySelector(`#${id}`);
  if (element && value) element.textContent = value;
}

function renderContent() {
  const event = config.event || {};
  setText("event-date", event.date);
  setText("event-time", event.time);
  setText("event-place", event.place);
  setText("dress-code", event.dressCode);
  setText("tribute-text", config.tributeText);

  if (event.mapUrl) {
    const map = document.querySelector("#map-link");
    map.href = event.mapUrl;
    map.classList.remove("hidden");
  }

  if (config.mainPhotoUrl) {
    const photo = document.querySelector("#main-photo");
    photo.src = config.mainPhotoUrl;
    photo.classList.remove("hidden");
    document.querySelector("#photo-placeholder").classList.add("hidden");
  }

  if (config.playlist?.length) {
    document.querySelector("#playlist").innerHTML = config.playlist.map((track, index) => `
      <article class="track">
        <span class="track-number">${String(index + 1).padStart(2, "0")}</span>
        <div><strong>${escapeHtml(track.title)}</strong><span>${escapeHtml(track.artist || "")}</span></div>
        ${track.url ? `<a href="${safeUrl(track.url)}" target="_blank" rel="noreferrer">Escuchar</a>` : ""}
      </article>`).join("");
  }

  const deck = document.querySelector("#memory-deck");
  if (deck && config.memories?.length) {
    deck.innerHTML = config.memories.map((memory, index) => `
      <article class="memory-card ${["♥", "♦"].includes(memory.suit) ? "red-suit" : ""}" tabindex="0" data-index="${index}">
        <span class="card-corner card-corner-top">${escapeHtml(memory.card)}<small>${memory.suit}</small></span>
        <img src="${safeUrl(new URL(memory.photo, window.location.href).href)}" alt="${escapeHtml(memory.stage)}" loading="lazy" />
        <div class="memory-caption">
          <span>${escapeHtml(memory.stage)}</span>
          <strong>${escapeHtml(memory.song)}</strong>
          <small>${escapeHtml(memory.artist)}</small>
          <a href="${safeUrl(memory.musicUrl)}" target="_blank" rel="noreferrer" aria-label="Escuchar ${escapeHtml(memory.song)} de ${escapeHtml(memory.artist)}">Escuchar un momento</a>
        </div>
        <span class="card-corner card-corner-bottom">${escapeHtml(memory.card)}<small>${memory.suit}</small></span>
      </article>`).join("");

    deck.querySelectorAll(".memory-card").forEach((card) => {
      const reveal = () => {
        deck.querySelectorAll(".memory-card.active").forEach((item) => item !== card && item.classList.remove("active"));
        card.classList.toggle("active");
      };
      card.addEventListener("click", (event) => {
        if (!event.target.closest("a")) reveal();
      });
      card.addEventListener("keydown", (event) => {
        if (["Enter", " "].includes(event.key)) { event.preventDefault(); reveal(); }
      });
    });
  }
}

function escapeHtml(value = "") {
  const node = document.createElement("div");
  node.textContent = value;
  return node.innerHTML;
}

function safeUrl(value = "") {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.href : "#";
  } catch { return "#"; }
}

document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    const selected = tab.dataset.type;
    typeInput.value = selected;
    document.querySelectorAll(".tab").forEach((item) => {
      const active = item === tab;
      item.classList.toggle("active", active);
      item.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll(".conditional-field").forEach((field) => {
      field.classList.toggle("hidden", field.dataset.for !== selected);
    });
    fileInput.required = selected === "foto";
    document.querySelector('[name="musicUrl"]').required = selected === "musica";
    document.querySelector("#message-label").textContent = selected === "mensaje" ? "Tu mensaje para Robert" : "Cuéntanos sobre este recuerdo";
  });
});

fileInput.addEventListener("change", () => {
  const label = document.querySelector(".upload-box strong");
  if (fileInput.files[0]) label.textContent = fileInput.files[0].name;
});

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  status.className = "form-status";

  if (!config.appsScriptUrl) {
    status.textContent = "El álbum se habilitará cuando la familia conecte Google Drive.";
    status.classList.add("error");
    return;
  }

  const file = fileInput.files[0];
  if (file && file.size > 8 * 1024 * 1024) {
    status.textContent = "La fotografía debe pesar menos de 8 MB.";
    status.classList.add("error");
    return;
  }

  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = "Guardando…";
  status.textContent = "Enviando tu recuerdo de forma segura…";

  try {
    const data = new FormData(form);
    const payload = {
      type: data.get("type"),
      name: data.get("name"),
      message: data.get("message"),
      musicUrl: data.get("musicUrl") || "",
      fileName: file?.name || "",
      mimeType: file?.type || "",
      fileData: file ? await fileToBase64(file) : ""
    };

    const response = await fetch(config.appsScriptUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload)
    });
    const result = await response.json();
    if (!result.ok) throw new Error(result.error || "No se pudo guardar el recuerdo");

    form.reset();
    status.textContent = "Gracias. Tu recuerdo ya forma parte del homenaje a Robert.";
    status.classList.add("success");
  } catch (error) {
    status.textContent = "No pudimos guardar el recuerdo. Inténtalo nuevamente en unos minutos.";
    status.classList.add("error");
    console.error(error);
  } finally {
    button.disabled = false;
    button.textContent = "Guardar recuerdo";
  }
});

renderContent();
fileInput.required = true;
