"use client";

/**
 * Account settings — rendered as a stack of sibling cards on the
 * Account tab in Settings:
 *
 *   1. Signed-in devices (the username is the Account header's line)
 *   2. Change username
 *   3. Change password
 *   4. Sign out
 *   5. Disable login (password-gated, with warning modal)
 *
 * Hides itself entirely when auth is disabled or the user isn't
 * signed in.
 */

import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Box,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
  Skeleton,
  Stack,
  Text,
} from "@fiestaboard/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, LogOut, ShieldAlert, ShieldCheck, ShieldOff, UserCog } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { toast } from "sonner";

import { SignedInDevices } from "@/components/settings/signed-in-devices";
import { useRouter } from "@/hooks/use-router";
import { useTranslations } from "@/i18n/translations";
import { api, ApiError } from "@/lib/api";
import { clearAccountDataOnDevice } from "@/lib/pwa/sign-out";

export function AccountSection() {
  const t = useTranslations("accountSection");
  const tDevices = useTranslations("signedInDevices");
  const [signOutError, setSignOutError] = useState(false);
  const router = useRouter();
  const queryClient = useQueryClient();

  const { data: authStatus, isLoading } = useQuery({
    queryKey: ["auth-status"],
    queryFn: api.getAuthStatus,
    staleTime: 30_000,
    retry: false,
  });

  if (isLoading) {
    return (
      <Card data-testid="account-loading">
        <CardHeader>
          <Skeleton className="h-4 w-24" />
        </CardHeader>
        <CardContent>
          <Skeleton className="h-20 w-full" />
        </CardContent>
      </Card>
    );
  }
  if (!authStatus) {
    return null;
  }

  // Auth is currently off — render a single "turn it on" card so the
  // tab still has a reason to exist and the user has a discoverable
  // path back to a locked-down install.
  if (authStatus.mode === "disabled") {
    return <EnableLoginCard />;
  }

  // Auth is on but the visitor isn't signed in — they shouldn't even
  // be reaching this page; the middleware will route them to /login.
  if (!authStatus.enabled || !authStatus.authenticated) {
    return null;
  }

  const username = authStatus.username ?? "—";

  const handleSignOut = async () => {
    setSignOutError(false);
    try {
      await api.logout();
    } catch {
      setSignOutError(true);
      return;
    }
    // The last-known board frames belong to this account: wipe them (2.8).
    await clearAccountDataOnDevice(queryClient);
    queryClient.removeQueries({ queryKey: ["auth-status"] });
    router.replace("/login");
  };

  return (
    <>
      {/* Who is signed in is the Account header's line (07e `321:9076`),
          not a card of its own (BB-FC-13). */}
      {authStatus.session_management_supported && <SignedInDevices />}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <UserCog className="h-4 w-4 text-muted-foreground" />
            {t("changeUsername.title")}
          </CardTitle>
          <CardDescription>{t("changeUsername.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <ChangeUsernameForm currentUsername={username} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <KeyRound className="h-4 w-4 text-muted-foreground" />
            {t("changePassword.title")}
          </CardTitle>
          <CardDescription>{t("changePassword.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <ChangePasswordForm />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <LogOut className="h-4 w-4 text-muted-foreground" />
            {t("signOut.title")}
          </CardTitle>
          <CardDescription>{t("signOut.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          {signOutError && (
            <Text role="alert" tone="destructive">
              {tDevices("error")}
            </Text>
          )}
          <Button type="button" variant="outline" onClick={handleSignOut}>
            <LogOut className="h-4 w-4" /> {t("signOut.button")}
          </Button>
        </CardContent>
      </Card>

      <Card className="border-destructive/40">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldOff className="h-4 w-4 text-destructive" />
            {t("disableLogin.title")}
          </CardTitle>
          <CardDescription>{t("disableLogin.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <DisableAuthDialog username={username} />
        </CardContent>
      </Card>
    </>
  );
}

/**
 * What a refused credential change says. A 401 is a wrong current password
 * (the session itself is checked first), worded in the reader's language
 * rather than the server's English `detail`; other refusals (a taken
 * username, a too-weak password) keep the server's specific reason.
 */
function credentialError(err: unknown, fallback: string, wrongPassword: string): string {
  if (err instanceof ApiError && err.status === 401) return wrongPassword;
  return err instanceof Error && err.message ? err.message : fallback;
}

function ChangeUsernameForm({ currentUsername }: { currentUsername: string }) {
  const t = useTranslations("accountSection");
  const queryClient = useQueryClient();
  const [newUsername, setNewUsername] = useState(currentUsername);
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!newUsername.trim() || !password) return;
    setSubmitting(true);
    try {
      await api.changeUsername(password, newUsername.trim());
      setPassword("");
      toast.success(t("changeUsername.success"));
      queryClient.invalidateQueries({ queryKey: ["auth-status"] });
    } catch (err) {
      toast.error(credentialError(err, t("changeUsername.failure"), t("passwordIncorrect")));
    } finally {
      setSubmitting(false);
    }
  };

  const unchanged = newUsername.trim() === currentUsername;

  return (
    <Box as="form" className="space-y-4 max-w-sm" onSubmit={onSubmit} aria-label={t("changeUsername.formAriaLabel")}>
      <Stack gap="2">
        <Label htmlFor="account-username">{t("changeUsername.newUsernameLabel")}</Label>
        <Input
          id="account-username"
          autoComplete="username"
          value={newUsername}
          onChange={(e) => setNewUsername(e.target.value)}
          disabled={submitting}
          required
          maxLength={64}
        />
      </Stack>
      <Stack gap="2">
        <Label htmlFor="account-username-password">{t("changeUsername.currentPasswordLabel")}</Label>
        <Input
          id="account-username-password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          disabled={submitting}
          required
        />
      </Stack>
      <Button type="submit" disabled={submitting || unchanged || !password}>
        {submitting ? t("changeUsername.submitting") : t("changeUsername.submit")}
      </Button>
    </Box>
  );
}

function ChangePasswordForm() {
  const t = useTranslations("accountSection");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword.length < 8) {
      setError(t("changePassword.tooShort"));
      return;
    }
    if (newPassword !== confirm) {
      setError(t("changePassword.mismatch"));
      return;
    }
    setSubmitting(true);
    try {
      await api.changePassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirm("");
      toast.success(t("changePassword.success"));
    } catch (err) {
      setError(credentialError(err, t("changePassword.failure"), t("passwordIncorrect")));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Box as="form" className="space-y-4 max-w-sm" onSubmit={onSubmit} aria-label={t("changePassword.formAriaLabel")}>
      <Stack gap="2">
        <Label htmlFor="account-current-password">{t("changePassword.currentPasswordLabel")}</Label>
        <Input
          id="account-current-password"
          type="password"
          autoComplete="current-password"
          value={currentPassword}
          onChange={(e) => setCurrentPassword(e.target.value)}
          disabled={submitting}
          required
        />
      </Stack>
      <Stack gap="2">
        <Label htmlFor="account-new-password">{t("changePassword.newPasswordLabel")}</Label>
        <Input
          id="account-new-password"
          type="password"
          autoComplete="new-password"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          disabled={submitting}
          required
          minLength={8}
        />
        <Text size="xs" tone="muted">
          {t("changePassword.newPasswordHint")}
        </Text>
      </Stack>
      <Stack gap="2">
        <Label htmlFor="account-confirm-password">{t("changePassword.confirmPasswordLabel")}</Label>
        <Input
          id="account-confirm-password"
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          disabled={submitting}
          required
          minLength={8}
        />
      </Stack>
      {error && (
        <Text tone="destructive" role="alert">
          {error}
        </Text>
      )}
      <Button type="submit" disabled={submitting || !currentPassword || !newPassword}>
        {submitting ? t("changePassword.submitting") : t("changePassword.submit")}
      </Button>
    </Box>
  );
}

function DisableAuthDialog({ username }: { username: string }) {
  const t = useTranslations("accountSection");
  const tCommon = useTranslations("common");
  const router = useRouter();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onConfirm = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!password) return;
    setSubmitting(true);
    try {
      await api.disableAuth(password);
      toast.success(t("disableLogin.success"));
      setPassword("");
      setOpen(false);
      // The install is now wide open — drop cached auth state and
      // send the user home. /login no longer applies.
      queryClient.removeQueries({ queryKey: ["auth-status"] });
      router.replace("/");
    } catch (err) {
      setError(credentialError(err, t("disableLogin.failure"), t("passwordIncorrect")));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setPassword("");
          setError(null);
        }
      }}
    >
      <AlertDialogTrigger asChild>
        <Button type="button" variant="destructive">
          <ShieldOff className="h-4 w-4" /> {t("disableLogin.button")}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 text-destructive" />
            {t("disableLogin.dialogTitle")}
          </AlertDialogTitle>
          {/* Base UI's Description takes `render`, not Radix's `asChild`. The
              `asChild` prop was inert, so the description rendered a <p> with
              a <div> Stack inside it — invalid nesting the browser reflows. */}
          <AlertDialogDescription render={<Stack gap="3" className="text-sm" />}>
            <Text tone="muted">
              {t.rich("disableLogin.dialogBody1", {
                name: () => (
                  <Text as="span" tone="muted" className="font-mono">
                    {username}
                  </Text>
                ),
              })}
            </Text>
            <Text tone="muted">
              {t.rich("disableLogin.dialogBody2", {
                strong: (chunks: ReactNode) => (
                  <Text as="span" weight="semibold" tone="muted">
                    {chunks}
                  </Text>
                ),
              })}
            </Text>
            <Text tone="muted">{t("disableLogin.dialogBody3")}</Text>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <Box as="form" onSubmit={onConfirm} className="space-y-3">
          <Stack gap="2">
            <Label htmlFor="disable-auth-password">{t("disableLogin.confirmPasswordLabel")}</Label>
            <Input
              id="disable-auth-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={submitting}
              required
              autoFocus
            />
          </Stack>
          {error && (
            <Text tone="destructive" role="alert">
              {error}
            </Text>
          )}
          <AlertDialogFooter>
            {/* Plain buttons rather than AlertDialogCancel /
                AlertDialogAction so the Radix primitives don't
                pre-close the dialog and shadow the form submit. */}
            <Button type="button" variant="outline" disabled={submitting} onClick={() => setOpen(false)}>
              {tCommon("cancel")}
            </Button>
            <Button type="submit" variant="destructive" disabled={submitting || !password}>
              {submitting ? t("disableLogin.confirming") : t("disableLogin.confirm")}
            </Button>
          </AlertDialogFooter>
        </Box>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function EnableLoginCard() {
  const t = useTranslations("accountSection");
  const router = useRouter();
  const queryClient = useQueryClient();
  const [submitting, setSubmitting] = useState(false);

  const onEnable = async () => {
    setSubmitting(true);
    try {
      await api.setAuthPreference(true);
      // /login now renders the setup form (mode flipped to "enabled",
      // no user exists yet). Drop the cached status so the next render
      // sees the new mode.
      queryClient.removeQueries({ queryKey: ["auth-status"] });
      router.push("/login");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("enableLogin.failure"));
      setSubmitting(false);
    }
  };

  return (
    <Card className="border-brand/40">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <ShieldCheck className="h-4 w-4 text-brand" />
          {t("enableLogin.title")}
        </CardTitle>
        <CardDescription>
          {t.rich("enableLogin.description", {
            strong: (chunks: ReactNode) => (
              <Text as="span" weight="semibold" tone="muted">
                {chunks}
              </Text>
            ),
          })}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Text tone="muted">{t("enableLogin.body")}</Text>
        <Button type="button" variant="brand" onClick={onEnable} disabled={submitting}>
          <ShieldCheck className="h-4 w-4" />
          {submitting ? t("enableLogin.submitting") : t("enableLogin.button")}
        </Button>
      </CardContent>
    </Card>
  );
}
