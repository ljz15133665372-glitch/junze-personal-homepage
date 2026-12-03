/* =========================================================
   Junze Li — Personal Homepage
   Digital Twin front-end
   ========================================================= */

(function () {
  "use strict";

  /* =========================================================
     Navigation
     ========================================================= */

  var navLinks = document.querySelectorAll(".site-nav a");

  navLinks.forEach(function (link) {
    link.addEventListener("click", function () {
      navLinks.forEach(function (item) {
        item.classList.remove("active");
      });
      link.classList.add("active");
    });
  });


  /* =========================================================
     Scroll Reveal
     ========================================================= */

  var sections = document.querySelectorAll(".section");

  if ("IntersectionObserver" in window) {
    var sectionObserver = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add("visible");
          }
        });
      },
      { threshold: 0.12 }
    );

    sections.forEach(function (section) {
      sectionObserver.observe(section);
    });
  } else {
    sections.forEach(function (section) {
      section.classList.add("visible");
    });
  }


  /* =========================================================
     Header State
     ========================================================= */

  var header = document.querySelector(".site-header");

  function handleScroll() {
    if (!header) return;
    header.classList.toggle("scrolled", window.scrollY > 40);
  }

  window.addEventListener("scroll", handleScroll);
  handleScroll();


  /* =========================================================
     Current Year
     ========================================================= */

  document.querySelectorAll("[data-year], #year").forEach(function (element) {
    element.textContent = new Date().getFullYear();
  });


  /* =========================================================
     Digital Twin
     ========================================================= */

  var twinInput = document.getElementById("twinInput");
  var twinSend = document.getElementById("twinSend");
  var twinChat = document.getElementById("twinChat");
  var twinHints = document.querySelectorAll(".twin-hint");
  var twinReset = document.getElementById("twinReset");
  var twinStatus = document.getElementById("twinStatus");
  var twinStatusText = document.getElementById("twinStatusText");
  var twinNote = document.getElementById("twinNote");

  var MAX_HISTORY = 12;
  var history = [];
  var busy = false;
  var welcomeText =
    "你好，我是小镜，李俊泽的数字分身。可以问我他的学习方向、教育经历、兴趣，或者怎么联系他。You can also ask in English.";

  function setStatus(kind, label, note) {
    if (twinStatus) {
      twinStatus.className = "twin-status" + (kind ? " is-" + kind : "");
    }
    if (twinStatusText) {
      twinStatusText.textContent = label;
    }
    if (twinNote && note !== undefined) {
      twinNote.textContent = note;
    }
  }

  function scrollChat() {
    if (!twinChat) return;
    twinChat.scrollTop = twinChat.scrollHeight;
  }

  function addMessage(role, text, options) {
    if (!twinChat) return null;

    var opts = options || {};

    var wrapper = document.createElement("div");
    wrapper.className =
      "twin-message " +
      (role === "user" ? "twin-message-user" : "twin-message-bot") +
      (opts.error ? " is-error" : "");

    var label = document.createElement("span");
    label.className = "twin-message-role";
    label.textContent =
      role === "user" ? "YOU" : opts.error ? "SYSTEM" : "DIGITAL TWIN";

    var content = document.createElement("p");
    content.textContent = text || "";

    wrapper.appendChild(label);
    wrapper.appendChild(content);
    twinChat.appendChild(wrapper);
    scrollChat();

    return { wrapper: wrapper, content: content };
  }

  function addTyping() {
    var node = addMessage("bot", "");
    if (!node) return null;

    node.content.textContent = "";

    var dots = document.createElement("span");
    dots.className = "twin-typing";
    dots.innerHTML = "<span></span><span></span><span></span>";
    node.content.appendChild(dots);

    return node;
  }

  function setBusy(value) {
    busy = value;
    if (twinSend) twinSend.disabled = value;
    if (twinInput) twinInput.disabled = value;
  }

  function trimHistory() {
    if (history.length > MAX_HISTORY) {
      history = history.slice(-MAX_HISTORY);
    }
  }

  function handleMeta(event) {
    if (event.mode === "llm") {
      setStatus("online", "ONLINE", "由公开资料 + 大模型实时回答");
      return;
    }

    if (event.mode === "fallback") {
      setStatus(
        "local",
        "LOCAL DEMO",
        "未配置模型密钥，当前用本地资料库回答（演示模式）"
      );
      return;
    }

    if (event.mode === "fallback-error") {
      setStatus(
        "error",
        "DEGRADED",
        "模型暂时不可用，已切换到本地资料库。" +
          (event.error ? " " + event.error : "")
      );
    }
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

    if (history.length && history[history.length - 1].role === "user") {
      history.pop();
    }

    setStatus("error", "ERROR", message);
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
        /* 忽略无法解析的心跳或空事件 */
      }
    });
  }

  async function sendQuestion(question) {
    var clean = String(question || "").trim();
    if (!clean || busy) return;

    setBusy(true);
    addMessage("user", clean);
    history.push({ role: "user", content: clean });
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
          messages: history.slice(-MAX_HISTORY),
          stream: true
        })
      });

      if (!response.ok) {
        var errorBody = await response.json().catch(function () {
          return {};
        });
        throw new Error(errorBody.error || "请求失败（HTTP " + response.status + "）");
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
      showFailure(error.message || "网络异常", null, answerNode);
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

    history.push({ role: "assistant", content: answerText.trim() });
    trimHistory();
  }


  /* =========================================================
     Health Check
     ========================================================= */

  fetch("/api/health")
    .then(function (response) {
      return response.json();
    })
    .then(function (data) {
      if (data.mode === "llm") {
        setStatus("online", "ONLINE", "由公开资料 + 大模型实时回答");
      } else {
        setStatus(
          "local",
          "LOCAL DEMO",
          "未配置模型密钥，当前用本地资料库回答（演示模式）"
        );
      }
    })
    .catch(function () {
      setStatus(
        "error",
        "OFFLINE",
        "无法连接本地服务，请确认服务器已启动。"
      );
    });


  /* =========================================================
     Events
     ========================================================= */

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

  twinHints.forEach(function (hint) {
    hint.addEventListener("click", function () {
      sendQuestion(hint.getAttribute("data-question") || "");
    });
  });

  if (twinReset) {
    twinReset.addEventListener("click", function () {
      if (busy) return;

      history = [];
      if (twinChat) {
        twinChat.textContent = "";
      }
      addMessage("bot", welcomeText);
      if (twinInput) {
        twinInput.value = "";
        twinInput.focus();
      }

      fetch("/api/health")
        .then(function (response) {
          return response.json();
        })
        .then(function (data) {
          if (data.mode === "llm") {
            setStatus("online", "ONLINE", "由公开资料 + 大模型实时回答");
          } else {
            setStatus(
              "local",
              "LOCAL DEMO",
              "未配置模型密钥，当前用本地资料库回答（演示模式）"
            );
          }
        })
        .catch(function () {
          setStatus("error", "OFFLINE", "无法连接本地服务，请确认服务器已启动。");
        });
    });
  }

})();


/* =========================================================
   Floating Digital Spirit: 小镜
   ========================================================= */

(function () {
  "use strict";

  var wrap = document.getElementById("spiritWrap");
  var spirit = document.getElementById("spirit");
  var bubble = document.getElementById("spiritBubble");
  var bubbleText = document.getElementById("bubbleText");
  var bubbleClose = document.getElementById("bubbleClose");

  if (!wrap || !spirit || !bubble || !bubbleText) return;

  var bubbleTimer = null;
  var moodTimer = null;
  var dragging = false;
  var didDrag = false;
  var suppressClick = false;
  var startX = 0;
  var startY = 0;
  var offsetX = 0;
  var offsetY = 0;
  var pupils = Array.prototype.slice.call(document.querySelectorAll(".spirit .pupil"));
  var lines = [
    "嘿嘿，找到我啦！",
    "我是小镜，Junze 的数字分身。",
    "你可以拖着我在页面上走走。",
    "欢迎常来看看 Junze 的主页！"
  ];

  function hideBubble() {
    window.clearTimeout(bubbleTimer);
    bubble.style.display = "none";
  }

  function say(text, hold) {
    bubbleText.textContent = text;
    bubble.style.display = "block";
    bubble.style.animation = "none";
    void bubble.offsetWidth;
    bubble.style.animation = "";
    window.clearTimeout(bubbleTimer);
    bubbleTimer = window.setTimeout(hideBubble, hold || 3800);
  }

  function react() {
    spirit.classList.remove("wiggle");
    void spirit.offsetWidth;
    spirit.classList.add("happy", "wiggle");
    window.clearTimeout(moodTimer);
    moodTimer = window.setTimeout(function () {
      spirit.classList.remove("happy", "wiggle");
    }, 900);
    say(lines[Math.floor(Math.random() * lines.length)]);
  }

  function trackEyes(event) {
    if (dragging) return;
    var rect = spirit.getBoundingClientRect();
    var dx = event.clientX - (rect.left + rect.width / 2);
    var dy = event.clientY - (rect.top + rect.height / 2);
    var distance = Math.sqrt(dx * dx + dy * dy);
    var range = 150;

    if (distance < range) {
      var strength = (range - distance) / range;
      var moveX = (dx / (distance || 1)) * 5 * strength;
      var moveY = (dy / (distance || 1)) * 4 * strength;
      pupils.forEach(function (pupil) {
        pupil.style.transform = "translate(" + moveX + "px," + moveY + "px)";
      });
      spirit.classList.toggle("shy", distance < 70);
    } else {
      pupils.forEach(function (pupil) {
        pupil.style.transform = "";
      });
      spirit.classList.remove("shy");
    }
  }

  spirit.addEventListener("click", function () {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    react();
  });

  spirit.addEventListener("keydown", function (event) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      react();
    }
  });

  spirit.addEventListener("pointerdown", function (event) {
    if (event.button !== undefined && event.button !== 0) return;
    var rect = wrap.getBoundingClientRect();
    dragging = true;
    didDrag = false;
    startX = event.clientX;
    startY = event.clientY;
    offsetX = event.clientX - rect.left;
    offsetY = event.clientY - rect.top;
    spirit.classList.add("dragging");
    if (spirit.setPointerCapture) spirit.setPointerCapture(event.pointerId);
    event.preventDefault();
  });

  spirit.addEventListener("pointermove", function (event) {
    if (!dragging) return;
    if (Math.abs(event.clientX - startX) > 5 || Math.abs(event.clientY - startY) > 5) {
      didDrag = true;
    }
    if (!didDrag) return;

    var maxX = Math.max(0, window.innerWidth - wrap.offsetWidth);
    var maxY = Math.max(0, window.innerHeight - wrap.offsetHeight);
    var x = Math.min(Math.max(event.clientX - offsetX, 0), maxX);
    var y = Math.min(Math.max(event.clientY - offsetY, 0), maxY);
    wrap.style.left = x + "px";
    wrap.style.top = y + "px";
    wrap.style.right = "auto";
    wrap.style.bottom = "auto";
  });

  function finishDrag(event) {
    if (!dragging) return;
    dragging = false;
    suppressClick = didDrag;
    spirit.classList.remove("dragging");
    if (spirit.releasePointerCapture && spirit.hasPointerCapture(event.pointerId)) {
      spirit.releasePointerCapture(event.pointerId);
    }
  }

  spirit.addEventListener("pointerup", finishDrag);
  spirit.addEventListener("pointercancel", finishDrag);
  window.addEventListener("pointermove", trackEyes, { passive: true });

  if (bubbleClose) {
    bubbleClose.addEventListener("click", hideBubble);
  }

  bubbleTimer = window.setTimeout(hideBubble, 5000);
})();
