"use client";

import React, { useState } from "react";
import type { DashboardSummary, Order } from "@/lib/types";
import { formatLocalizedDate, useI18n, type TranslationKey } from "@/lib/i18n";

type PaymentPanelProps = {
  summary: DashboardSummary | null;
  authenticated: boolean;
  defaultMethod: "cash" | "upi";
  orderMethods: Record<string, "cash" | "upi">;
  payingOrderIds: Record<string, boolean>;
  onSelectOrderMethod: (orderId: string, method: "cash" | "upi") => void;
  onMarkPaid: (orderId: string, method: "cash" | "upi") => void;
};

export function PaymentPanel({
  summary,
  authenticated,
  defaultMethod,
  orderMethods,
  payingOrderIds,
  onSelectOrderMethod,
  onMarkPaid,
}: PaymentPanelProps) {
  const { language, t } = useI18n();
  const [historyFilter, setHistoryFilter] = useState<"all" | "cash" | "upi">("all");

  const orders: Order[] = summary?.orders ?? [];
  const pendingOrders = orders.filter((order) => order.status !== "paid");
  const transactions = summary?.transactions ?? [];
  const filteredTransactions = transactions.filter((tx) =>
    historyFilter === "all" ? true : tx.method === historyFilter
  );

  const breakdown = summary?.today_payment_breakdown;
  const pendingCount = summary?.pending_payment_count ?? pendingOrders.length;
  const pendingTotal =
    summary?.pending_payment_total ??
    pendingOrders.reduce((acc, ord) => acc + Number(ord.total_amount || 0), 0).toFixed(2);
  const statusLabels: Record<Order["status"], TranslationKey> = {
    new: "New",
    preparing: "Preparing",
    ready: "Ready",
    served: "Served",
    paid: "Paid",
  };
  const roleLabels: Record<string, TranslationKey> = {
    owner: "Owner",
    manager: "Manager",
    kitchen: "Kitchen",
    waiter: "Waiter",
  };

  return (
    <div className="mt-4 space-y-6">
      {/* Payment Summary Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-800">{t("Pending Bills")}</p>
          <p className="mt-1 text-xl font-extrabold text-amber-950">₹{pendingTotal}</p>
          <p className="text-[11px] text-amber-800">{t("{count} unpaid order", { count: pendingCount })}</p>
        </div>
        <div className="rounded-xl border border-teal-200 bg-teal-50/70 p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-teal-800">{t("Today’s Revenue")}</p>
          <p className="mt-1 text-xl font-extrabold text-teal-950">₹{summary?.today_sales_total ?? "0.00"}</p>
          <p className="text-[11px] text-teal-800">{t("{count} settled today", { count: summary?.today_paid_orders_count ?? 0 })}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">{t("Cash Today")}</p>
          <p className="mt-1 text-xl font-extrabold text-slate-900">₹{breakdown?.cash_total ?? "0.00"}</p>
          <p className="text-[11px] text-slate-500">{t("{count} cash payment", { count: breakdown?.cash_count ?? 0 })}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">{t("UPI Today")}</p>
          <p className="mt-1 text-xl font-extrabold text-slate-900">₹{breakdown?.upi_total ?? "0.00"}</p>
          <p className="text-[11px] text-slate-500">{t("{count} UPI payment", { count: breakdown?.upi_count ?? 0 })}</p>
        </div>
      </div>

      {/* Pending Orders Queue */}
      <div>
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-slate-900">{t("Pending Payments")}</h3>
            <p className="text-xs text-slate-500">{t("Select Cash or UPI and settle unpaid orders")}</p>
          </div>
          <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800">
            {t("{count} Pending", { count: pendingOrders.length })}
          </span>
        </div>

        {pendingOrders.length === 0 ? (
          <div className="rounded-xl border border-dashed border-teal-200 bg-teal-50/40 p-5 text-center text-xs text-slate-600">
            {t("All orders are settled. No pending payments right now.")}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {pendingOrders.map((ord) => {
              const selectedMethod = orderMethods[ord.id] ?? defaultMethod;
              const isPaying = Boolean(payingOrderIds[ord.id]);
              return (
                <div key={ord.id} className="flex flex-col justify-between rounded-xl border border-teal-200 bg-white p-4 shadow-2xs">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-base font-extrabold text-slate-900">{ord.reference_label}</span>
                      <div className="flex items-center gap-1.5">
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-700">
                          {t(statusLabels[ord.status])}
                        </span>
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-800">
                          {t("Unpaid")}
                        </span>
                      </div>
                    </div>
                    {ord.items?.length ? (
                      <ul className="mt-2 space-y-1 text-xs text-slate-600">
                        {ord.items.map((item, idx) => (
                          <li key={`${ord.id}-pay-item-${idx}`}>
                            {item.qty} × {item.name}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    <p className="mt-2 text-xl font-extrabold text-teal-950">₹{ord.total_amount}</p>
                  </div>

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                    <div role="group" aria-label={t("Payment method for {order}", { order: ord.reference_label })} className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                      {(["cash", "upi"] as const).map((method) => (
                        <button
                          key={method}
                          type="button"
                          disabled={isPaying}
                          onClick={() => onSelectOrderMethod(ord.id, method)}
                          className={`rounded-md px-2.5 py-1 text-xs font-bold uppercase transition ${
                            selectedMethod === method
                              ? "bg-teal-600 text-white shadow-2xs"
                              : "text-slate-600 hover:text-slate-900"
                          } disabled:opacity-50`}
                        >
                          {t(method === "cash" ? "Cash" : "UPI")}
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      disabled={isPaying}
                      onClick={() => onMarkPaid(ord.id, selectedMethod)}
                      className="rounded-lg bg-teal-600 px-3.5 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {isPaying ? t("Recording...") : t("Mark Paid ({method})", { method: t(selectedMethod === "cash" ? "Cash" : "UPI") })}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Transaction History */}
      <div className="border-t border-slate-100 pt-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">{t("Transaction History")}</h3>
            <p className="text-xs text-slate-500">{t("Settled payments recorded in the backend ledger")}</p>
          </div>
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
            {(["all", "cash", "upi"] as const).map((filter) => (
              <button
                key={filter}
                type="button"
                onClick={() => setHistoryFilter(filter)}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold uppercase transition ${
                  historyFilter === filter
                    ? "bg-white text-teal-800 shadow-2xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {t(filter === "all" ? "All" : filter === "cash" ? "Cash" : "UPI")}
              </button>
            ))}
          </div>
        </div>

        {filteredTransactions.length === 0 ? (
          <div className="rounded-xl bg-slate-50 px-4 py-4 text-center text-xs text-slate-500">
            {historyFilter === "all"
              ? t("No transactions recorded yet.")
              : t("No {method} transactions recorded yet.", {
                  method: t(historyFilter === "cash" ? "Cash" : "UPI"),
                })}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
            {filteredTransactions.map((tx) => (
              <div key={tx.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-slate-900">{tx.reference_label}</span>
                    <span className="rounded-full bg-teal-100 px-2 py-0.5 text-[10px] font-bold uppercase text-teal-800">
                      {t("Paid")}
                    </span>
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-slate-700">
                      {t(tx.method === "cash" ? "Cash" : "UPI")}
                    </span>
                    {!authenticated && tx.is_sample && (
                      <span className="text-[10px] text-slate-400">{t("Sample data")}</span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    {formatLocalizedDate(tx.paid_at, language)}
                    {tx.recorded_by_name
                      ? ` · ${t("Recorded by {name} ({role})", {
                          name: tx.recorded_by_name,
                          role: tx.recorded_by_role ? t(roleLabels[tx.recorded_by_role] ?? "Staff") : t("Staff"),
                        })}`
                      : ""}
                  </p>
                </div>
                <span className="text-sm font-extrabold text-teal-950">₹{tx.amount}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
