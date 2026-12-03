/* =========================================================
   Aurora App · 面板路由 / 数字分身 / 反馈
   ========================================================= */
(function () {
  "use strict";

  var IS_FILE = window.location.protocol === "file:";

  function explainError(message) {
    if (IS_FILE) {
      return "页面是以文件方式打开的，连不上后端。请先运行“启动个人主页.bat”，再通过 http://127.0.0.1:8787 访问。";
    }
    if (/Failed to fetch|NetworkError|Load failed|fetch/i.test(message || "")) {
      return "连不上本地服务。请确认已运行 server/server.mjs，并通过 http://127.0.0.1:8787 打开页面。";
    }
    return message || "网络异常";
  }

  /* ---------------- 面板路由 ---------------- */
  var layer = document.getElementById("panelLayer");
  var backBtn = document.getElementById("panelBack");
  var titleEl = document.getElementById("panelTitle");
  var eyebrowEl = document.getElementById("panelEyebrow");
  var statusEl = document.getElementById("panelStatus");
  var views = Array.prototype.slice.call(document.querySelectorAll(".view"));

  var VIEWS = {
    profile: {
      eyebrow: "PROFILE · AURORA ARCHIVE",
      title: "个人资料",
      status: "01 / 03"
    },
    twin: {
      eyebrow: "DIGITAL TWIN · 小镜",
      title: "数字分身",
      status: "02 / 03"
    },
    feedback: {
      eyebrow: "FEEDBACK · 星海回信",
      title: "反馈",
      status: "03 / 03"
    }
  };

  var current = "profile";

  function openPanel(id) {
    var key = VIEWS[id] ? id : "profile";
    current = key;

    views.forEach(function (view) {
      view.classList.toggle("on", view.id === "view-" + key);
    });

    var meta = VIEWS[key];
    eyebrowEl.textContent = meta.eyebrow;
    titleEl.textContent = meta.title;
    statusEl.textContent = meta.status;

    layer.classList.add("on");
    layer.setAttribute("aria-hidden", "false");
    document.body.classList.add("panel-open");
    layer.scrollTop = 0;

    if (window.location.hash !== "#" + key) {
      window.history.replaceState(null, "", "#" + key);
    }

    if (key === "twin") {
      refreshHealth();
      window.setTimeout(function () {
        if (twinInput) twinInput.focus();
      }, 420);
    }
  }

  function closePanel() {
    layer.classList.remove("on");
    layer.setAttribute("aria-hidden", "true");
    document.body.classList.remove("panel-open");
    backBtn.blur();

    if (window.location.hash) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
  }

  window.AuroraApp = {
    openPanel: openPanel,
    close: closePanel
  };

  backBtn.addEventListener("click", closePanel);

  layer.addEventListener("click", function (event) {
    if (event.target === layer) closePanel();
  });

  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && layer.classList.contains("on")) {
      closePanel();
    }
  });

  /* ---------------- 数字分身 ---------------- */
  var twinChat = document.getElementById("twinChat");
  var twinInput = document.getElementById("twinInput");
  var twinSend = document.getElementById("twinSend");
  var twinReset = document.getElementById("twinReset");
  var twinStatus = document.getElementById("twinStatus");
  var twinStatusText = document.getElementById("twinStatusText");

  var MAX_HISTORY = 12;
  var chatHistory = [];
  var busy = false;
  var healthChecked = false;

  var welcomeText =
    "你好，我是小镜，李俊泽的数字分身。可以问我他的学习方向、教育经历、兴趣，也可以问任何其他问题。";

  function setStatus(kind, label) {
    if (!twinStatus) return;
    twinStatus.className = "twin-status" + (kind ? " is-" + kind : "");
    if (twinStatusText) twinStatusText.textContent = label;
  }

  function scrollChat() {
    if (twinChat) twinChat.scrollTop = twinChat.scrollHeight;
  }

  function addMessage(role, text, options) {
    if (!twinChat) return null;

    var opts = options || {};
    var wrapper = document.createElement("div");
    wrapper.className =
      "twin-message " +
      (role === "user" ? "twin-message-user" : "twin-message-bot") +
      (opts.error ? " twin-message-error" : "");

    var roleEl = document.createElement("span");
    roleEl.className = "twin-role";
    roleEl.textContent = role === "user" ? "YOU" : "DIGITAL TWIN";

    var content = document.createElement("p");
    content.textContent = text || "";

    wrapper.appendChild(roleEl);
    wrapper.appendChild(content);
    twinChat.appendChild(wrapper);
    scrollChat();

    return { wrapper: wrapper, content: content };
  }

  function addTyping() {
    if (!twinChat) return null;

    var wrapper = document.createElement("div");
    wrapper.className = "twin-message twin-message-bot";

    var roleEl = document.createElement("span");
    roleEl.className = "twin-role";
    roleEl.textContent = "DIGITAL TWIN";

    var dots = document.createElement("span");
    dots.className = "twin-typing";
    dots.innerHTML = "<span></span><span></span><span></span>";

    wrapper.appendChild(roleEl);
    wrapper.appendChild(dots);
    twinChat.appendChild(wrapper);
    scrollChat();

    return { wrapper: wrapper };
  }

  function setBusy(value) {
    busy = value;
    if (twinSend) twinSend.disabled = value;
    if (twinInput) twinInput.disabled = value;
  }

  function trimHistory() {
    if (chatHistory.length > MAX_HISTORY) {
      chatHistory = chatHistory.slice(-MAX_HISTORY);
    }
  }

  function handleMeta(event) {
    if (event.mode === "llm") {
      setStatus("online", "ONLINE");
      return;
    }
    if (event.mode === "fallback") {
      setStatus("local", "LOCAL FAQ");
      return;
    }
    if (event.mode === "fallback-error") {
      setStatus("error", "DEGRADED");
    }
  }

  function parseSseBlock(raw, onEvent) {
    raw.split(/\r?\n/).forEach(function (line) {
      var trimmed = line.trim();
      if (!trimmed || trimmed.charAt(0) === ":") return;
      if (trimmed.indexOf("data:") !== 0) return;

      var payload = trimmed.slice(5).trim();
      if (!payload) return;

      try {
        onEvent(JSON.parse(payload));
      } catch (error) {
        /* 忽略心跳或空事件 */
      }
    });
  }

  function showFailure(message, typing, answerNode) {
    if (typing && typing.wrapper.parentNode) {
      typing.wrapper.remove();
    }

    if (!answerNode) {
      addMessage("bot", "抱歉，这次没能回答：" + message, { error: true });
    } else {
      var note = document.createElement("p");
      note.className = "twin-error-note";
      note.textContent = "（回答中断：" + message + "）";
      answerNode.wrapper.appendChild(note);
      scrollChat();
    }

    if (
      chatHistory.length &&
      chatHistory[chatHistory.length - 1].role === "user"
    ) {
      chatHistory.pop();
    }

    setStatus("error", "ERROR");
  }

  async function sendQuestion(question) {
    var clean = String(question || "").trim();
    if (!clean || busy) return;

    setBusy(true);
    addMessage("user", clean);
    chatHistory.push({ role: "user", content: clean });
    trimHistory();

    var typing = addTyping();
    var answerNode = null;
    var answerText = "";
    var finished = false;

    try {
      var response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: chatHistory.slice(-MAX_HISTORY),
          stream: true
        })
      });

      if (!response.ok) {
        var errorBody = await response.json().catch(function () {
          return {};
        });
        throw new Error(
          errorBody.error || "请求失败（HTTP " + response.status + "）"
        );
      }

      if (!response.body) {
        throw new Error("当前浏览器不支持流式响应");
      }

      var reader = response.body.getReader();
      var decoder = new TextDecoder("utf-8");
      var buffer = "";

      while (true) {
        var chunk = await reader.read();
        if (chunk.done) break;

        buffer += decoder.decode(chunk.value, { stream: true });

        var boundary;
        while ((boundary = buffer.indexOf("\n\n")) !== -1) {
          var raw = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);

          parseSseBlock(raw, function (event) {
            if (event.type === "meta") {
              handleMeta(event);
              return;
            }

            if (event.type === "delta") {
              if (typing && typing.wrapper.parentNode) {
                typing.wrapper.remove();
              }

              if (!answerNode) {
                answerNode = addMessage("bot", "");
              }

              answerText += event.text || "";
              answerNode.content.textContent = answerText;
              scrollChat();
              return;
            }

            if (event.type === "error") {
              throw new Error(event.error || "回答失败");
            }

            if (event.type === "done") {
              finished = true;
            }
          });
        }
      }
    } catch (error) {
      if (typing && typing.wrapper.parentNode) {
        typing.wrapper.remove();
      }
      showFailure(explainError(error.message), null, answerNode);
      return;
    } finally {
      if (twinInput) twinInput.value = "";
      setBusy(false);
      if (twinInput) twinInput.focus();
    }

    if (typing && typing.wrapper.parentNode) {
      typing.wrapper.remove();
    }

    if (!finished || !answerText.trim()) {
      showFailure("没有收到完整回答，请重试。", null, answerNode);
      return;
    }

    chatHistory.push({ role: "assistant", content: answerText.trim() });
    trimHistory();
  }

  if (twinSend && twinInput) {
    twinSend.addEventListener("click", function () {
      sendQuestion(twinInput.value);
    });

    twinInput.addEventListener("keydown", function (event) {
      if (event.key === "Enter") {
        event.preventDefault();
        sendQuestion(twinInput.value);
      }
    });
  }

  Array.prototype.forEach.call(
    document.querySelectorAll(".hint-chip"),
    function (hint) {
      hint.addEventListener("click", function () {
        sendQuestion(hint.getAttribute("data-question") || "");
      });
    }
  );

  if (twinReset) {
    twinReset.addEventListener("click", function () {
      if (busy) return;

      chatHistory = [];
      if (twinChat) twinChat.textContent = "";
      addMessage("bot", welcomeText);
      if (twinInput) {
        twinInput.value = "";
        twinInput.focus();
      }
      refreshHealth();
    });
  }

  function refreshHealth() {
    return fetch("/api/health")
      .then(function (response) {
        return response.json();
      })
      .then(function (data) {
        healthChecked = true;
        if (data.mode === "llm") {
          setStatus("online", "ONLINE");
        } else {
          setStatus("local", "LOCAL FAQ");
        }
      })
      .catch(function () {
        setStatus("error", IS_FILE ? "FILE MODE" : "OFFLINE");
      });
  }

  /* ---------------- 反馈 ---------------- */
  var feedbackForm = document.getElementById("feedbackForm");
  var feedbackDone = document.getElementById("feedbackDone");
  var feedbackAgain = document.getElementById("feedbackAgain");
  var feedbackNote = document.getElementById("feedbackNote");
  var feedbackSubmit = document.getElementById("feedbackSubmit");

  function resetFeedback() {
    if (feedbackForm) {
      feedbackForm.reset();
      feedbackForm.hidden = false;
    }
    if (feedbackDone) feedbackDone.hidden = true;
    if (feedbackNote) {
      feedbackNote.textContent = "最多 2000 字";
      feedbackNote.classList.remove("is-error");
    }
    if (feedbackSubmit) feedbackSubmit.disabled = false;
  }

  if (feedbackForm) {
    feedbackForm.addEventListener("submit", function (event) {
      event.preventDefault();

      var data = new FormData(feedbackForm);
      var message = String(data.get("message") || "").trim();

      if (!message) {
        if (feedbackNote) {
          feedbackNote.textContent = "先写点什么再发送吧。";
          feedbackNote.classList.add("is-error");
        }
        return;
      }

      if (feedbackSubmit) feedbackSubmit.disabled = true;
      if (feedbackNote) {
        feedbackNote.textContent = "正在发送…";
        feedbackNote.classList.remove("is-error");
      }

      fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: String(data.get("name") || "").trim(),
          contact: String(data.get("contact") || "").trim(),
          message: message
        })
      })
        .then(function (response) {
          return response.json().then(function (body) {
            if (!response.ok) {
              throw new Error(body.error || "发送失败");
            }
            return body;
          });
        })
        .then(function () {
          feedbackForm.hidden = true;
          if (feedbackDone) feedbackDone.hidden = false;
        })
        .catch(function (error) {
          if (feedbackNote) {
            feedbackNote.textContent = explainError(error.message);
            feedbackNote.classList.add("is-error");
          }
          if (feedbackSubmit) feedbackSubmit.disabled = false;
        });
    });
  }

  if (feedbackAgain) {
    feedbackAgain.addEventListener("click", resetFeedback);
  }

  /* ---------------- 启动 ---------------- */
  if (IS_FILE) {
    var notice = document.createElement("div");
    notice.className = "file-mode-notice";
    notice.innerHTML =
      '当前是“直接打开文件”模式，数字分身无法连接后端。请运行 <b>启动个人主页.bat</b>，或改用 <a href="http://127.0.0.1:8787">http://127.0.0.1:8787</a> 访问。';
    document.body.appendChild(notice);
  }

  refreshHealth();

  var initialView = (window.location.hash || "").replace("#", "");
  if (VIEWS[initialView]) {
    window.setTimeout(function () {
      openPanel(initialView);
    }, 700);
  }
})();
