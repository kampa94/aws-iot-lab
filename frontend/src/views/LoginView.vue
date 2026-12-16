<script setup lang="ts">
import {onMounted, ref} from "vue";
import {useRoute, useRouter} from "vue-router";

import {completeNewPassword, login} from "../api";
import {useSession, type Session} from "../composables/useSession";

const REGISTERED_MESSAGE = "Registrazione riuscita. Accedi con le tue credenziali.";

const router = useRouter();
const route = useRoute();
const {setSession} = useSession();

const step = ref<"credentials" | "new-password">("credentials");
const email = ref("");
const password = ref("");
const newPassword = ref("");
const challengeEmail = ref("");
const challengeSession = ref("");
const submitting = ref(false);
const notice = ref<string | null>(null);
const noticeAlert = ref(false);

function showNotice(message: string, alert: boolean): void {
    notice.value = message;
    noticeAlert.value = alert;
}

onMounted(() => {
    if (route.query["registered"] !== "1") {
        return;
    }
    showNotice(REGISTERED_MESSAGE, false);
    void router.replace({path: "/login"});
});

function enterSession(session: Session): void {
    setSession(session);
    void router.push("/");
}

async function submitLogin(): Promise<void> {
    if (submitting.value) {
        return;
    }
    const mail = email.value.trim();
    if (mail.length === 0 || password.value.length === 0) {
        showNotice("Inserire email e password.", true);
        return;
    }
    notice.value = null;
    submitting.value = true;
    const outcome = await login(mail, password.value);
    submitting.value = false;
    if (outcome.kind === "error") {
        showNotice(outcome.error.message, true);
        return;
    }
    if (outcome.kind === "new-password-required") {
        step.value = "new-password";
        challengeEmail.value = outcome.challenge.email;
        challengeSession.value = outcome.challenge.session;
        password.value = "";
        showNotice(`Nuova password richiesta per ${outcome.challenge.email}.`, false);
        return;
    }
    enterSession(outcome.session);
}

async function submitNewPassword(): Promise<void> {
    if (submitting.value) {
        return;
    }
    if (newPassword.value.length === 0) {
        showNotice("Inserire la nuova password.", true);
        return;
    }
    notice.value = null;
    submitting.value = true;
    const result = await completeNewPassword(
        challengeEmail.value,
        challengeSession.value,
        newPassword.value,
    );
    submitting.value = false;
    if (!result.ok) {
        newPassword.value = "";
        showNotice(result.error.message, true);
        return;
    }
    enterSession(result.data);
}

function backToCredentials(): void {
    step.value = "credentials";
    challengeEmail.value = "";
    challengeSession.value = "";
    newPassword.value = "";
    password.value = "";
    notice.value = null;
}
</script>

<template>
    <div class="view">
        <section class="card login-card" aria-labelledby="login-title">
            <div class="section-heading">
                <div>
                    <h2 id="login-title">Accedi</h2>
                    <p class="section-note">Sessione utente nExpressed, via backend proxy.</p>
                </div>
            </div>

            <form
                v-if="step === 'credentials'"
                class="controls onboard-controls"
                novalidate
                @submit.prevent="submitLogin"
            >
                <label class="field field--device" for="login-email">
                    <span>Email</span>
                    <input
                        id="login-email"
                        v-model.trim="email"
                        type="email"
                        autocomplete="username"
                        spellcheck="false"
                        placeholder="utente@esempio.it"
                    />
                </label>
                <label class="field" for="login-password">
                    <span>Password</span>
                    <input
                        id="login-password"
                        v-model="password"
                        type="password"
                        autocomplete="current-password"
                        placeholder="Password"
                    />
                </label>
                <button type="submit" :aria-disabled="submitting">
                    {{ submitting ? "Accesso…" : "Accedi" }}
                </button>
                <button type="button" class="secondary-button" @click="router.push('/register')">
                    Registrati
                </button>
            </form>

            <form
                v-else
                class="controls onboard-controls"
                novalidate
                @submit.prevent="submitNewPassword"
            >
                <label class="field field--device" for="login-new-password">
                    <span>Nuova password per {{ challengeEmail }}</span>
                    <input
                        id="login-new-password"
                        v-model="newPassword"
                        type="password"
                        autocomplete="new-password"
                        placeholder="Nuova password"
                        aria-describedby="login-new-password-hint"
                    />
                    <span id="login-new-password-hint" class="field-hint">
                        Prima autenticazione: scegliere una password definitiva.
                    </span>
                </label>
                <button type="submit" :aria-disabled="submitting">
                    {{ submitting ? "Salvataggio…" : "Imposta password" }}
                </button>
                <button type="button" class="secondary-button" @click="backToCredentials">
                    Torna al login
                </button>
            </form>

            <div v-if="notice !== null" aria-live="polite" aria-atomic="true">
                <p class="empty-state" :role="noticeAlert ? 'alert' : undefined">{{ notice }}</p>
            </div>

            <p class="section-note">
                I token restano solo in memoria: al refresh della pagina serve di nuovo l'accesso.
            </p>
        </section>
    </div>
</template>
