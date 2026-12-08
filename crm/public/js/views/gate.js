/** Вход и регистрация с подтверждением e-mail и телефона. */
import { api, field, h, token, toast } from "../core.js";
import { state, render, go, toggleTheme } from "../app.js";

const art = () =>
  h("div", { class: "gate-art" },
    h("div", { class: "line" }, h("div", { class: "mark" }, "R"), h("b", {}, "RuCRM")),
    h("div", { class: "lede display" }, "Клиент, ", h("em", {}, "разговор"), " и сделка — в одном окне."),
    h("div", { class: "foot" },
      "Переписка из Telegram, WhatsApp, MAX и Avito приходит в общий инбокс: сотрудник отвечает из CRM, ",
      "клиент получает сообщение в своём мессенджере. Данные хранятся в вашей базе на территории России."
    )
  );

export function renderLogin() {
  const email = h("input", { type: "email", required: true, autofocus: true, placeholder: "you@company.ru" });
  const password = h("input", { type: "password", required: true, placeholder: "••••••••" });
  const alert = h("div", { class: "alert", style: { display: "none" } });
  const submit = h("button", { class: "btn solid wide", type: "submit" }, "Войти");

  const form = h("form", {
    onsubmit: async (e) => {
      e.preventDefault();
      submit.disabled = true;
      submit.textContent = "Проверяем…";
      try {
        const data = await api("/auth/login", { method: "POST", body: { email: email.value, password: password.value } });
        token.set(data.access_token);
        state.user = data.user;
        go("/");
        render();
      } catch (err) {
        alert.textContent = err.message;
        alert.style.display = "block";
        submit.disabled = false;
        submit.textContent = "Войти";
      }
    },
  },
    h("h2", {}, "С возвращением"),
    h("p", { class: "sub" }, "Войдите, чтобы продолжить работу с клиентами."),
    alert,
    field("Рабочая почта", email),
    field("Пароль", password),
    submit,
    h("div", { class: "switcher" },
      h("span", {}, "Нет аккаунта?"),
      h("a", { onclick: () => { go("/register"); render(); } }, "Зарегистрироваться")
    ),
    h("div", { class: "switcher" },
      h("a", { onclick: () => { toggleTheme(); render(); } }, "Сменить тему")
    )
  );

  return h("div", { class: "gate" }, art(), h("div", { class: "gate-form" }, form));
}

export function renderRegister() {
  const host = h("div", { class: "gate-form" });
  const wrap = h("div", { class: "gate" }, art(), host);
  showForm(host);
  return wrap;
}

function showForm(host) {
  const name = h("input", { type: "text", required: true, placeholder: "Иванова Анна" });
  const email = h("input", { type: "email", required: true, placeholder: "anna@company.ru" });
  const phone = h("input", { type: "tel", required: true, placeholder: "+7 999 123-45-67" });
  const password = h("input", { type: "password", required: true, minlength: 8, placeholder: "минимум 8 символов" });
  const consent = h("input", { type: "checkbox", required: true });
  const alert = h("div", { class: "alert", style: { display: "none" } });
  const submit = h("button", { class: "btn solid wide", type: "submit" }, "Создать аккаунт");

  const form = h("form", {
    onsubmit: async (e) => {
      e.preventDefault();
      submit.disabled = true;
      submit.textContent = "Отправляем коды…";
      try {
        const res = await api("/auth/register", {
          method: "POST",
          body: {
            full_name: name.value, email: email.value, phone: phone.value,
            password: password.value, pd_consent: consent.checked,
          },
        });
        host.replaceChildren(verifyStep({ email: email.value, phone: phone.value, password: password.value }, res));
      } catch (err) {
        alert.textContent = err.message;
        alert.style.display = "block";
        submit.disabled = false;
        submit.textContent = "Создать аккаунт";
      }
    },
  },
    h("h2", {}, "Создать аккаунт"),
    h("p", { class: "sub" }, "Подтвердим почту и телефон — это два коротких кода."),
    alert,
    field("ФИО", name),
    field("Рабочая почта", email),
    field("Телефон", phone),
    field("Пароль", password),
    h("label", { class: "check", style: { marginBottom: "18px" } },
      consent,
      h("span", {}, "Согласен на обработку персональных данных в соответствии с 152-ФЗ")
    ),
    submit,
    h("div", { class: "switcher" },
      h("span", {}, "Уже есть аккаунт?"),
      h("a", { onclick: () => { go("/login"); render(); } }, "Войти")
    )
  );

  host.replaceChildren(form);
}

function verifyStep(creds, requirements) {
  const alert = h("div", { class: "alert", style: { display: "none" } });
  const status = { email: !requirements.email_required, phone: !requirements.phone_required };

  const block = (channel, label, destination) => {
    const input = h("input", { type: "text", maxlength: 6, inputmode: "numeric", placeholder: "······" });
    const confirmBtn = h("button", { class: "btn", type: "button" }, "Подтвердить");
    const done = h("div", { class: "done-mark", style: { display: "none" } }, h("span", {}, "✓"), h("span", {}, "подтверждено"));
    const row = h("div", { class: "code-row" }, input, confirmBtn);

    confirmBtn.onclick = async () => {
      try {
        const res = await api("/auth/verify", { method: "POST", body: { email: creds.email, channel, code: input.value } });
        status.email = res.email_verified;
        status.phone = res.phone_verified;
        if (res[`${channel}_verified`]) {
          row.style.display = "none";
          resend.style.display = "none";
          done.style.display = "flex";
        }
        if (res.completed) finish();
      } catch (err) {
        alert.textContent = err.message;
        alert.style.display = "block";
      }
    };

    const resend = h("a", { onclick: async () => {
      try {
        await api("/auth/resend", { method: "POST", body: { email: creds.email, channel } });
        toast("Код отправлен повторно");
      } catch (err) { toast(err.message); }
    } }, "Отправить код ещё раз");

    return h("div", { class: "field" },
      h("label", {}, `${label} · ${destination}`),
      row, done,
      h("div", { class: "switcher", style: { marginTop: "8px" } }, resend)
    );
  };

  async function finish() {
    try {
      const data = await api("/auth/login", { method: "POST", body: { email: creds.email, password: creds.password } });
      token.set(data.access_token);
      state.user = data.user;
      toast("Аккаунт подтверждён");
      go("/");
      render();
    } catch (err) { toast(err.message); }
  }

  return h("div", { class: "box" },
    h("h2", {}, "Подтверждение"),
    h("p", { class: "sub" }, "Введите коды из письма и SMS. В демо-режиме коды печатаются в логе сервера."),
    alert,
    requirements.email_required ? block("email", "Код из письма", creds.email) : null,
    requirements.phone_required ? block("phone", "Код из SMS", creds.phone) : null,
    h("div", { class: "switcher" }, h("a", { onclick: () => { go("/login"); render(); } }, "Вернуться ко входу"))
  );
}
