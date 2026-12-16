import React, { useState } from 'react';
import { Check, Copy, Gift, RefreshCw, Sparkles, Users, X } from 'lucide-react';
import {
  CREDIT_INTERVAL_SECONDS,
  CreditWallet,
  DAILY_CREDITS_LIMIT,
  HUGLIES_MODELS,
  REFERRAL_REQUIRED_SPEND,
  REFERRAL_REWARD_CREDITS,
  ReferralRecord,
} from '../types/huglies';
import { applyReferralCodeToWallet } from '../lib/firestoreService';

interface CreditsModalProps {
  uid: string;
  displayName: string;
  wallet: CreditWallet;
  referrals: ReferralRecord[];
  myProgress: ReferralRecord | null;
  onClose: () => void;
  onRefreshCredits: () => Promise<void>;
  onWalletUpdated: (nextWallet: CreditWallet) => void;
}

export const CreditsModal: React.FC<CreditsModalProps> = ({
  uid,
  displayName,
  wallet,
  referrals,
  myProgress,
  onClose,
  onRefreshCredits,
  onWalletUpdated,
}) => {
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [friendCodeInput, setFriendCodeInput] = useState('');
  const [codeMessage, setCodeMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const inviteUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/?ref=${wallet.referralCode}`
      : `/?ref=${wallet.referralCode}`;

  const totalCredits = wallet.dailyRemaining + wallet.bonusCredits;

  const handleCopyLink = () => {
    navigator.clipboard.writeText(inviteUrl);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  const handleCopyCode = () => {
    navigator.clipboard.writeText(wallet.referralCode);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  const handleApplyFriendCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!friendCodeInput.trim() || busy) return;
    setBusy(true);
    setCodeMessage(null);
    try {
      const res = await applyReferralCodeToWallet(uid, displayName, friendCodeInput);
      setCodeMessage({ ok: res.ok, text: res.message });
      if (res.ok && res.wallet) {
        onWalletUpdated(res.wallet);
        setFriendCodeInput('');
        await onRefreshCredits();
      }
    } catch (err) {
      setCodeMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'Could not link referral code.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleManualRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefreshCredits();
    } finally {
      setRefreshing(false);
    }
  };

  const totalEarnedFromReferrals =
    referrals.filter((r) => r.status === 'claimed').length * REFERRAL_REWARD_CREDITS;

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-xl border border-zinc-800 bg-zinc-950 rounded-2xl p-6 space-y-5 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between border-b border-zinc-900 pb-3">
          <div>
            <h2 className="text-base font-semibold text-white">Daily Credits &amp; Referrals</h2>
            <p className="text-xs text-zinc-400">
              {DAILY_CREDITS_LIMIT} free daily credits reset every day (UTC), plus +{REFERRAL_REWARD_CREDITS} bonus credits per friend.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-zinc-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Wallet Balances */}
        <div className="grid grid-cols-3 gap-3">
          <div className="border border-zinc-800 bg-black rounded-xl p-3.5">
            <p className="text-[11px] text-zinc-500">Total Available</p>
            <p className="font-mono text-2xl font-bold text-white tabular-nums mt-1">
              {totalCredits}
            </p>
            <p className="text-[11px] text-zinc-400 mt-0.5">
              Each {CREDIT_INTERVAL_SECONDS}s = 1 base cr
            </p>
          </div>
          <div className="border border-zinc-800 bg-black rounded-xl p-3.5">
            <p className="text-[11px] text-zinc-500">Daily Allowance</p>
            <p className="font-mono text-2xl font-bold text-white tabular-nums mt-1">
              {wallet.dailyRemaining}
              <span className="text-sm text-zinc-500">/{wallet.dailyLimit}</span>
            </p>
            <p className="text-[11px] text-zinc-400 mt-0.5">Resets daily</p>
          </div>
          <div className="border border-zinc-800 bg-black rounded-xl p-3.5">
            <p className="text-[11px] text-zinc-500">Referral Bonus</p>
            <p className="font-mono text-2xl font-bold text-white tabular-nums mt-1">
              +{wallet.bonusCredits}
            </p>
            <p className="text-[11px] text-zinc-400 mt-0.5">Never expires</p>
          </div>
        </div>

        {/* Model Credit Rates (each 20s = 1 base credit × model rate) */}
        <div className="border border-zinc-900 bg-black rounded-xl p-3.5 space-y-2">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-medium text-zinc-300">Model Credit Rates</span>
            <span className="text-zinc-500">Every {CREDIT_INTERVAL_SECONDS}s billed by model tier</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {HUGLIES_MODELS.map((m) => (
              <div
                key={m.id}
                className="flex items-center justify-between px-2.5 py-1.5 rounded-lg border border-zinc-900 bg-zinc-950 text-[11px]"
              >
                <span className="text-zinc-200 truncate">{m.name}</span>
                <span className="font-mono text-white tabular-nums shrink-0 ml-2">
                  {m.creditsPer20s} cr / {CREDIT_INTERVAL_SECONDS}s
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Share Referral Link */}
        <div className="border border-zinc-800 bg-black rounded-xl p-4 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Gift className="w-4 h-4 text-white shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-semibold text-white">
                  Refer a friend, earn +{REFERRAL_REWARD_CREDITS} credits
                </h3>
                <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
                  Share your link below. When a friend signs up and uses all {REFERRAL_REQUIRED_SPEND} of their daily credits, you automatically earn +{REFERRAL_REWARD_CREDITS} bonus credits.
                </p>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2">
              <span className="font-mono text-xs text-zinc-200 truncate">{inviteUrl}</span>
              <button
                type="button"
                onClick={handleCopyLink}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold bg-white text-black rounded hover:bg-zinc-200 shrink-0 cursor-pointer"
              >
                {copiedLink ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                <span>{copiedLink ? 'Copied Link' : 'Copy Link'}</span>
              </button>
            </div>

            <div className="flex items-center justify-between text-xs text-zinc-400 pt-1">
              <span>
                Your referral code:{' '}
                <code className="font-mono text-white font-semibold">{wallet.referralCode}</code>
              </span>
              <button
                type="button"
                onClick={handleCopyCode}
                className="text-xs text-zinc-300 hover:text-white underline cursor-pointer"
              >
                {copiedCode ? 'Copied Code' : 'Copy Code'}
              </button>
            </div>
          </div>
        </div>

        {/* If user was referred or can still enter a friend's referral code */}
        {myProgress ? (
          <div className="border border-zinc-900 bg-black rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-zinc-300 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-white" />
                Referred via <code className="font-mono text-white">{myProgress.referralCode}</code>
              </span>
              <span className="font-mono text-zinc-400 tabular-nums">
                {myProgress.friendCreditsSpent} / {myProgress.requiredCredits} starter credits used
              </span>
            </div>
            <div className="w-full h-1.5 bg-zinc-900 rounded-full overflow-hidden">
              <div
                className="h-full bg-white transition-all"
                style={{
                  width: `${Math.min(100, (myProgress.friendCreditsSpent / myProgress.requiredCredits) * 100)}%`,
                }}
              />
            </div>
            <p className="text-[11px] text-zinc-500">
              {myProgress.status === 'pending'
                ? `Use ${myProgress.requiredCredits - myProgress.friendCreditsSpent} more credit(s) to unlock +${myProgress.rewardAmount} bonus credits for your referrer.`
                : `Completed! Your referrer earned +${myProgress.rewardAmount} bonus credits.`}
            </p>
          </div>
        ) : !wallet.referredByCode && wallet.totalSpent === 0 ? (
          <form
            onSubmit={handleApplyFriendCode}
            className="border border-zinc-900 bg-black rounded-xl p-4 space-y-2.5"
          >
            <label className="block text-xs font-medium text-zinc-300">
              Have a friend&apos;s referral code?
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={friendCodeInput}
                onChange={(e) => setFriendCodeInput(e.target.value.toUpperCase())}
                placeholder="Enter invite code (e.g. HUG...)"
                className="flex-1 px-3 py-2 text-xs font-mono bg-zinc-950 border border-zinc-800 focus:border-white rounded-lg text-white outline-none"
              />
              <button
                type="submit"
                disabled={busy || !friendCodeInput.trim()}
                className="px-3.5 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-zinc-200 disabled:opacity-40 cursor-pointer"
              >
                {busy ? 'Linking...' : 'Apply'}
              </button>
            </div>
            {codeMessage && (
              <p className={`text-xs ${codeMessage.ok ? 'text-emerald-400' : 'text-red-400'}`}>
                {codeMessage.text}
              </p>
            )}
          </form>
        ) : null}

        {/* Referred Friends Tracker */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-300 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5" />
              <span>
                Referred Friends ({referrals.length})
                {totalEarnedFromReferrals > 0 ? ` · +${totalEarnedFromReferrals} earned` : ''}
              </span>
            </span>
            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={refreshing}
              className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-white cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${refreshing ? 'animate-spin' : ''}`} />
              <span>Sync Rewards</span>
            </button>
          </div>

          <div className="border border-zinc-900 bg-black rounded-xl divide-y divide-zinc-900 max-h-52 overflow-y-auto">
            {referrals.length === 0 ? (
              <div className="p-5 text-center text-xs text-zinc-500">
                No referrals yet. Share your link above to earn +{REFERRAL_REWARD_CREDITS} credits per friend.
              </div>
            ) : (
              referrals.map((r) => {
                const pct = Math.min(100, (r.friendCreditsSpent / r.requiredCredits) * 100);
                return (
                  <div key={r.id} className="p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-white truncate">
                        {r.friendName}
                      </span>
                      <span
                        className={`text-[11px] font-mono ${
                          r.status === 'claimed'
                            ? 'text-emerald-400'
                            : r.status === 'qualified'
                              ? 'text-white font-semibold'
                              : 'text-zinc-400'
                        }`}
                      >
                        {r.status === 'claimed'
                          ? `+${r.rewardAmount} credits earned`
                          : r.status === 'qualified'
                            ? `Qualified (+${r.rewardAmount})`
                            : `${r.friendCreditsSpent}/${r.requiredCredits} used`}
                      </span>
                    </div>
                    <div className="w-full h-1.5 bg-zinc-900 rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          r.status === 'claimed' ? 'bg-emerald-400' : 'bg-white'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
