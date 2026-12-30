import { CheckoutRecoveryBanner } from "./CheckoutRecoveryBanner";
import {
  rememberCheckoutForRecovery,
  clearCheckoutRecovery,
  readRecoverableCheckout,
  dismissCheckoutRecovery,
  checkoutRecoveryProperties,
  type CheckoutRecovery,
} from "@/lib/checkout-recovery";
import { useEffect, useState } from "react";
import { Check, Sparkles } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { createCheckout, getCheckoutOffer } from "@/lib/billing.functions";
import {
  minimumPlanForEntitlement,
  isOfferedPlan,
  OFFERED_PLAN_IDS,
  newPlanHighlights,
  newPlanBillingPeriod,
  newPlanPrice,
  planName,
  TRIAL_DAYS,
  type EntitlementKey,
  type BillingPeriod,
  type PaidPlanId,
} from "@/lib/plans";
import { safeNavigationHref } from "@/lib/safe-url";
import { OPEN_SOURCE_REPOSITORY_URL } from "@/lib/open-source";
import { motionTokens } from "@/lib/motion";
import { captureProductEvent } from "@/lib/posthog";
import { beginCheckoutTracking, forceCheckoutReplay } from "@/lib/checkout-tracking";

export function UpgradeDialog({
  trigger,
  feature,
  open,
  onOpenChange,
  source,
}: {
  /** Where the dialog was opened from, for analytics (for example "dashboard_banner"). */
  source?: string;
  trigger?: React.ReactNode;
  feature?: EntitlementKey;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  showFreeOption?: boolean;
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const isOpen = open ?? internalOpen;
  const [selectedPlan, setPlan] = useState<PaidPlanId>(() =>
    feature ? minimumPlanForEntitlement(feature) : "store",
  );
  const [period, setPeriod] = useState<BillingPeriod>("monthly");
  const [offer, setOffer] = useState<Awaited<ReturnType<typeof getCheckoutOffer>> | null>(null);
  const [recoverable, setRecoverable] = useState<CheckoutRecovery | null>(null);
  const [loading, setLoading] = useState(false);
  const [offerError, setOfferError] = useState(false);
  const reduced = useReducedMotion();
  const managedAvailable = offer?.fullyManagedCheckoutAvailable === true;
  const plan = isOfferedPlan(selectedPlan) ? selectedPlan : "creator";
  const price = newPlanPrice(plan, period);
  const analyticsSource = source ?? (feature ? `feature:${feature}` : "upgrade_button");
  useEffect(() => {
    if (!isOpen) return;
    captureProductEvent("upgrade_dialog_opened", {
      source: analyticsSource,
      feature: feature ?? null,
      plan,
      billing_interval: period,
    });
    forceCheckoutReplay();
    // Count each opening once; plan and period changes inside the dialog are not new opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);
  useEffect(() => {
    if (!isOpen) {
      setOffer(null);
      setRecoverable(null);
      return;
    }
    let live = true;
    setOffer(null);
    setRecoverable(null);
    setOfferError(false);
    void getCheckoutOffer()
      .then((value) => {
        if (live) {
          setOffer(value);
          const record = readRecoverableCheckout({ hasAccess: value.active });
          setRecoverable(record);
          if (record) {
            setPlan(record.plan);
            setPeriod(record.period);
          }
        }
      })
      .catch(() => {
        if (live) setOfferError(true);
      });
    return () => {
      live = false;
    };
  }, [isOpen]);
  async function startCheckout(selection = { plan, period }) {
    const { plan } = selection;
    clearCheckoutRecovery();
    setRecoverable(null);
    if (plan === "creator_plus" && !managedAvailable) return;
    const period = newPlanBillingPeriod(plan, selection.period);
    if (!offer) return;
    if (offer.active) {
      window.location.href = "/settings?section=plan";
      return;
    }
    const properties = {
      source: analyticsSource,
      surface: "upgrade_dialog",
      plan,
      billing_interval: period,
      trial: offer.trialEligible,
    };
    if (offer.trialEligible) captureProductEvent("trial_cta_clicked", properties);
    setLoading(true);
    try {
      const result = await createCheckout({
        data: { plan, period, returnTo: "dashboard", storageUnits: 0, contactTier: 500 },
      });
      if (result.alreadyOnPlan) {
        toast.success(result.message);
        setLoading(false);
        return;
      }
      const destination = safeNavigationHref(result.url);
      if (!destination) throw new Error("Checkout returned an invalid destination.");
      captureProductEvent("checkout_started", properties);
      beginCheckoutTracking({ plan, trial: offer.trialEligible, surface: "upgrade_dialog" });
      if (!new URL(destination, window.location.origin).pathname.startsWith("/onboarding"))
        rememberCheckoutForRecovery({
          plan,
          period,
          trial: offer.trialEligible,
          surface: "upgrade_dialog",
        });
      window.location.href = destination;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not start checkout.");
      setLoading(false);
    }
  }
  return (
    <Dialog
      open={isOpen}
      onOpenChange={(value) => {
        setInternalOpen(value);
        onOpenChange?.(value);
      }}
    >
      {trigger !== null && (
        <DialogTrigger asChild>
          {trigger ?? (
            <button className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground">
              <Sparkles className="size-4" />
              Upgrade
            </button>
          )}
        </DialogTrigger>
      )}
      <DialogContent className="max-w-2xl overflow-x-hidden overflow-y-auto p-0">
        <div className="bg-[#17213a] p-6 text-white">
          <DialogTitle className="font-ui-display text-3xl">
            Room for your next chapter.
          </DialogTitle>
          <DialogDescription className="mt-2 text-white/65">
            Choose the tools your business needs.
          </DialogDescription>
        </div>
        <div className="px-6 pb-6">
          <div className="my-4 flex gap-2" role="group" aria-label="Billing period">
            {(["monthly", "yearly"] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={period === value}
                onClick={() => setPeriod(value)}
                className={`rounded-full px-4 py-2 text-sm font-semibold ${period === value ? "bg-[#17213a] text-white" : "border border-border"}`}
              >
                {value === "monthly" ? "Monthly" : "Yearly · 2 months free"}
              </button>
            ))}
          </div>
          {offer &&
            !offer.active &&
            recoverable &&
            (managedAvailable || recoverable.plan !== "creator_plus") && (
              <CheckoutRecoveryBanner
                record={recoverable}
                busy={loading}
                variant="dialog"
                onRetry={() => {
                  captureProductEvent(
                    "checkout_recovery_retry_clicked",
                    checkoutRecoveryProperties(recoverable, "upgrade_dialog"),
                  );
                  setPlan(recoverable.plan);
                  setPeriod(recoverable.period);
                  void startCheckout(recoverable);
                }}
                onDismiss={() => {
                  dismissCheckoutRecovery();
                  captureProductEvent(
                    "checkout_recovery_banner_dismissed",
                    checkoutRecoveryProperties(recoverable, "upgrade_dialog"),
                  );
                  setRecoverable(null);
                }}
              />
            )}
          <div className="grid gap-3 sm:grid-cols-2">
            {OFFERED_PLAN_IDS.map((value) => (
              <button
                key={value}
                aria-pressed={plan === value}
                disabled={value === "creator_plus" && !managedAvailable}
                onClick={() => setPlan(value)}
                className={`rounded-2xl border p-4 text-left transition-colors focus-visible:ring-2 focus-visible:ring-primary ${value === plan ? "border-primary bg-primary/5" : "border-border"}`}
              >
                <span className="block text-sm font-semibold">{planName(value)}</span>
                <span className="mt-3 block text-3xl font-semibold">
                  {newPlanPrice(value, period).label}
                  <span className="text-xs font-normal text-muted-foreground">
                    {newPlanPrice(value, period).cadence}
                  </span>
                </span>
                {value === "creator_plus" && period === "yearly" && (
                  <span className="mt-2 block text-xs text-muted-foreground">Billed monthly</span>
                )}
                {value === "creator_plus" && offer?.fullyManagedCheckoutAvailable === false && (
                  <span className="mt-2 block text-xs text-muted-foreground">
                    Currently unavailable
                  </span>
                )}
              </button>
            ))}
          </div>
          <AnimatePresence mode="wait" initial={false}>
            <motion.ul
              key={plan}
              initial={reduced ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: reduced ? 1 : 0 }}
              transition={{ duration: reduced ? 0 : motionTokens.duration.fast }}
              className="my-6 grid gap-3 sm:grid-cols-2"
            >
              {newPlanHighlights(plan).map((item) => (
                <li key={item} className="flex gap-2 text-sm">
                  <Check className="mt-0.5 size-4 shrink-0 text-primary" />
                  {item}
                </li>
              ))}
            </motion.ul>
          </AnimatePresence>
          <p className="rounded-xl bg-muted p-4 text-sm leading-6">
            {offer?.active
              ? "Your current contract stays in place until you choose a change in Billing."
              : offer?.trialEligible
                ? `Card, UPI or wallet required. $0 today, then ${price.label}${price.cadence} plus applicable tax after ${TRIAL_DAYS} full days. We’ll email you one day before the first charge and ask for feedback. No charge if you cancel before the trial ends. Cancelling during the trial ends it and your access immediately. Your trial includes the ${planName(plan)} plan.`
                : offer
                  ? `Your trial has already been used. ${price.label}${price.cadence} plus applicable tax is due at checkout. Review the final total before paying.`
                  : offerError
                    ? "We couldn’t verify your billing eligibility. Reopen this dialog to try again."
                    : "Checking your trial eligibility…"}
          </p>
          <button
            onClick={() => void startCheckout()}
            disabled={!offer || loading || (plan === "creator_plus" && !managedAvailable)}
            className="mt-5 w-full rounded-xl bg-primary py-3.5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {plan === "creator_plus" && !managedAvailable && offer
              ? "Creator+ checkout is currently unavailable"
              : loading
                ? "Opening secure checkout…"
                : offer?.active
                  ? "Choose my plan in Billing"
                  : offer?.trialEligible
                    ? `Start ${TRIAL_DAYS}-day ${planName(plan)} trial`
                    : "Continue to checkout"}
          </button>
          <p className="mt-3 text-center text-xs leading-5 text-muted-foreground">
            New accounts prepare their page and Brain before checkout. Add-ons are available after
            the trial.{" "}
            <a href={OPEN_SOURCE_REPOSITORY_URL} className="underline">
              Free Forever
            </a>{" "}
            is our self-hosted open-source edition.
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
