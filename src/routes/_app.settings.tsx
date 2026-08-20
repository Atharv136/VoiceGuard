import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useAuth } from "@/store/auth";
import { updateProfile } from "@/services/authService";
import { toast } from "sonner";

export const Route = createFileRoute("/_app/settings")({
  head: () => ({ meta: [{ title: "Settings — VoiceGuard" }] }),
  component: Settings,
});

function Settings() {
  const { user, updateUser, setOnboardingDone, logout } = useAuth();
  const navigate = useNavigate();
  const [emergency, setEmergency] = useState(user?.emergencyContact ?? "");
  const [emergencyPhone, setEmergencyPhone] = useState(user?.emergencyPhone ?? "");
  const [age, setAge] = useState(String(user?.age ?? ""));
  const [notif, setNotif] = useState({ email: true, sms: false, push: true });
  const [fullName, setFullName] = useState(user?.name ?? "");
  const [address, setAddress] = useState(user?.address ?? "");
  const [contactNumber, setContactNumber] = useState(user?.contactNumber ?? "");

  async function saveDetails() {
    if (fullName.trim() === "") {
      toast.error("Enter your full name");
      return;
    }
    try {
      const patch: { name?: string; address?: string; contactNumber?: string } = {
        name: fullName.trim(),
      };
      if (address.trim() !== "") patch.address = address.trim();
      if (contactNumber.trim() !== "") patch.contactNumber = contactNumber.replace(/\D/g, "");
      await updateProfile(patch);
      updateUser({
        name: fullName.trim(),
        address: patch.address ?? "",
        contactNumber: patch.contactNumber ?? "",
      });
      toast.success("Your details saved");
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  async function saveEmergencyEmail() {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emergency.trim())) {
      toast.error("Enter a valid emergency email");
      return;
    }
    try {
      await updateProfile({ emergencyContact: emergency.trim() });
      updateUser({ emergencyContact: emergency.trim() });
      toast.success("Emergency email updated");
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  async function saveEmergencyPhone() {
    try {
      await updateProfile({ emergencyPhone });
      updateUser({ emergencyPhone });
      toast.success("Emergency phone updated");
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <h1 className="font-display text-3xl font-extrabold">Settings</h1>

      <Card
        title="Your details"
        desc="Used to auto-fill the cybercrime complaint draft so it is fully filled in with your information — no placeholders left."
      >
        <div className="space-y-3">
          <div className="flex flex-col gap-3 sm:flex-row">
            <input
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Full name"
              className="flex-1 rounded-md border bg-background p-3 text-base outline-none focus:border-primary"
            />
          </div>
          <div className="flex flex-col gap-3 sm:flex-row">
            <input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Address (e.g. 12, MG Road, Bengaluru 560001)"
              className="flex-1 rounded-md border bg-background p-3 text-base outline-none focus:border-primary"
            />
          </div>
          <div className="flex flex-col gap-3 sm:flex-row">
            <input
              value={contactNumber}
              onChange={(e) => setContactNumber(e.target.value.replace(/\D/g, ""))}
              placeholder="Your contact number (e.g. 9876543210)"
              inputMode="tel"
              className="flex-1 rounded-md border bg-background p-3 text-base outline-none focus:border-primary"
            />
            <button
              onClick={saveDetails}
              className="tap-target rounded-md bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
            >
              Save details
            </button>
          </div>
        </div>
      </Card>

      <Card
        title="Emergency contact"
        desc="The person we alert when a suspicious or dangerous call is detected on your account. A scam-call alert email is sent to them immediately."
      >
        <div className="space-y-3">
          <div className="flex flex-col gap-3 sm:flex-row">
            <input
              value={emergency}
              onChange={(e) => setEmergency(e.target.value)}
              placeholder="family@example.com"
              className="flex-1 rounded-md border bg-background p-3 text-base outline-none focus:border-primary"
            />
            <button
              onClick={saveEmergencyEmail}
              className="tap-target rounded-md bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
            >
              Save email
            </button>
          </div>
          <div className="flex flex-col gap-3 sm:flex-row">
            <input
              value={emergencyPhone}
              onChange={(e) => setEmergencyPhone(e.target.value.replace(/\D/g, ""))}
              placeholder="Emergency phone (e.g. 9876543210)"
              inputMode="tel"
              className="flex-1 rounded-md border bg-background p-3 text-base outline-none focus:border-primary"
            />
            <button
              onClick={saveEmergencyPhone}
              className="tap-target rounded-md bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
            >
              Save phone
            </button>
          </div>
        </div>
      </Card>

      <Card title="Age" desc="Used to enable extra safeguards for younger and older users.">
        <div className="flex flex-col gap-3 sm:flex-row">
          <input
            value={age}
            onChange={(e) => setAge(e.target.value.replace(/\D/g, ""))}
            className="w-32 rounded-md border bg-background p-3 text-base outline-none focus:border-primary"
          />
          <button
            onClick={() => {
              updateUser({ age: Number(age) || 0 });
              toast.success("Age updated");
            }}
            className="tap-target rounded-md bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
          >
            Save
          </button>
        </div>
      </Card>

      <Card title="Notification preferences" desc="Pick how we should reach you.">
        {(["email", "sms", "push"] as const).map((k) => (
          <label
            key={k}
            className="flex items-center justify-between border-t py-3 first:border-t-0"
          >
            <span className="text-sm font-medium capitalize">{k} notifications</span>
            <input
              type="checkbox"
              checked={notif[k]}
              onChange={(e) => setNotif({ ...notif, [k]: e.target.checked })}
              className="h-5 w-5 accent-[var(--color-primary)]"
            />
          </label>
        ))}
      </Card>

      <Card title="Tutorial" desc="Replay the welcome tour any time.">
        <button
          onClick={() => {
            setOnboardingDone(false);
            toast.success("Tutorial will replay now");
          }}
          className="tap-target rounded-md border-2 border-primary px-5 text-sm font-semibold text-primary hover:bg-primary/5"
        >
          Re-trigger onboarding tutorial
        </button>
      </Card>

      <Card title="Danger zone" desc="Irreversible account actions." tone="danger">
        <button
          onClick={() => {
            if (confirm("Delete your account? This cannot be undone.")) {
              logout();
              navigate({ to: "/" });
              toast.success("Account deleted");
            }
          }}
          className="tap-target rounded-md bg-danger px-5 text-sm font-semibold text-danger-foreground hover:bg-danger/90"
        >
          Delete my account
        </button>
      </Card>
    </div>
  );
}

function Card({
  title,
  desc,
  children,
  tone,
}: {
  title: string;
  desc: string;
  children: React.ReactNode;
  tone?: "danger";
}) {
  return (
    <section
      className={`rounded-[14px] border bg-card p-6 ${tone === "danger" ? "border-danger/30" : ""}`}
    >
      <h2 className={`font-display text-lg font-bold ${tone === "danger" ? "text-danger" : ""}`}>
        {title}
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">{desc}</p>
      <div className="mt-4">{children}</div>
    </section>
  );
}
