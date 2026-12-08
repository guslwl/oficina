import { AlertCircle, Eye, EyeOff, Lock } from "lucide-react";
import { type FormEvent, useState } from "react";
import { login, PortalApiError } from "../api";

export interface LoginViewProps {
  sessionExpiredMessage?: string | null;
  onLoginSuccess: () => void;
}

export function LoginView({ sessionExpiredMessage, onLoginSuccess }: LoginViewProps) {
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (submitting) {
      return;
    }

    if (!password.trim()) {
      setErrorMessage("Informe a senha de acesso.");
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);

    try {
      const result = await login(password, rememberMe);
      if (result.authenticated) {
        setPassword("");
        onLoginSuccess();
      } else {
        setErrorMessage("Não foi possível iniciar a sessão.");
      }
    } catch (err) {
      if (err instanceof PortalApiError) {
        if (err.status === 429 && err.retryAfterSeconds) {
          setErrorMessage(`${err.message} (Tente novamente em ${err.retryAfterSeconds}s.)`);
        } else {
          setErrorMessage(err.message);
        }
      } else {
        setErrorMessage("Não foi possível conectar ao servidor do portal.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  const displayedAlert = errorMessage ?? sessionExpiredMessage ?? null;

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-slate-50 px-4 py-8 pb-[max(2rem,env(safe-area-inset-bottom))]">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-600 text-white shadow-xs">
            <Lock className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="text-xl font-bold text-slate-900">Portal de Ordens de Serviço</h1>
          <p className="mt-1 text-sm text-slate-500">
            Consulta interna da oficina • Somente leitura
          </p>
        </div>

        {displayedAlert ? (
          <div
            role="alert"
            className="mb-4 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
            <span>{displayedAlert}</span>
          </div>
        ) : null}

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div>
            <label
              htmlFor="portal-password"
              className="mb-1.5 block text-sm font-medium text-slate-700"
            >
              Senha ou PIN de acesso
            </label>
            <div className="relative">
              <input
                id="portal-password"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (errorMessage) {
                    setErrorMessage(null);
                  }
                }}
                autoComplete="current-password"
                placeholder="Digite a senha do portal"
                disabled={submitting}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white py-2.5 pr-12 pl-3.5 text-base text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:bg-slate-100"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                className="absolute inset-y-0 right-0 flex min-w-[44px] items-center justify-center rounded-r-xl text-slate-500 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer"
              >
                {showPassword ? (
                  <EyeOff className="h-5 w-5" aria-hidden="true" />
                ) : (
                  <Eye className="h-5 w-5" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          <label className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-700 select-none">
            <input
              type="checkbox"
              checked={rememberMe}
              onChange={(e) => setRememberMe(e.target.checked)}
              disabled={submitting}
              className="h-5 w-5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
            />
            <span>Manter sessão conectada</span>
          </label>

          <button
            type="submit"
            disabled={submitting}
            className="flex min-h-[48px] w-full items-center justify-center rounded-xl bg-blue-600 px-4 py-3 text-base font-semibold text-white shadow-xs transition-colors hover:bg-blue-700 active:bg-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:opacity-60 cursor-pointer"
          >
            {submitting ? "Entrando..." : "Entrar"}
          </button>
        </form>
      </div>
    </div>
  );
}
