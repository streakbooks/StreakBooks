import { useRef, useState } from "react";
import { Link, useNavigate, useRouteContext } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { useCan } from "@/hooks/use-can";
import { useFormat } from "@/hooks/use-format";
import {
  convertPurchaseOrderToBill,
  getPurchaseOrder,
  savePurchaseOrder,
} from "@/lib/purchases/purchases.functions";
import {
  getPurchaseOrderActivity,
  managePurchaseOrder,
  receivePurchaseOrder,
  reversePurchaseReceipt,
  recordPurchaseOrderSupplierConfirmation,
  inspectPurchaseOrderReceipt,
  reversePurchaseOrderReceiptInspection,
} from "@/lib/purchases/po-controls.functions";
import {
  createPurchaseOrderReturn,
  reversePurchaseOrderReturn,
} from "@/lib/purchases/returns.functions";
import { friendlyAuthError } from "@/lib/auth-helpers";
import { getOrganisationConfig } from "@/lib/settings/settings-centre.functions";
import { impliedDiscountMinor } from "@/lib/purchases/po-convert";
import { remainingToReceive } from "@/lib/purchases/po-receipt";
import { billableQuantity } from "@/lib/purchases/po-partial-bill";
import { returnablePurchaseOrderQuantity } from "@/lib/purchases/po-return";
import {
  formatPurchaseQuantity,
  isPurchaseOrderLate,
  purchaseOrderCopyInput,
} from "@/lib/purchases/po-presentation";
import type { PurchaseOrderDetail } from "@/lib/purchases/purchase-order-data";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { TotalsSummary } from "@/components/common/TotalsSummary";
import { EmptyState, LoadingState } from "@/components/common/states";
import { RecordWorkspace } from "@/components/workspace/RecordWorkspace";
import { WorkspaceInsights } from "@/components/workspace/WorkspaceInsights";
import { StatusBadge } from "@/components/common/stat-card";
import { TableCard } from "@/components/common/table-card";
import { DocumentActions } from "@/components/documents/DocumentActions";
import { RecordLookupSelect } from "@/components/lookup/RecordLookupSelect";
import { DocumentRecordPanel } from "@/components/documents/DocumentRecordPanel";
import { RecordDiscussButton } from "@/components/messaging/RecordDiscussButton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

type OrderAction = "submit" | "approve" | "reject" | "reset" | "send" | "cancel";
const actionLabels: Record<OrderAction, string> = {
  submit: "Submit for approval",
  approve: "Approve order",
  reject: "Reject order",
  reset: "Return to draft",
  send: "Mark as sent",
  cancel: "Cancel order",
};
const todayDate = () => new Date().toISOString().slice(0, 10);

export function PurchaseOrderDetailScreen({
  companyId,
  orderId,
}: {
  companyId: string;
  orderId: string;
}) {
  const fmt = useFormat();
  const formatQuantity = (value: number) => formatPurchaseQuantity(value, fmt.locale);
  const { can } = useCan();
  const { user } = useRouteContext({ from: "/_authenticated" });
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const fetchOrder = useServerFn(getPurchaseOrder);
  const fetchActivity = useServerFn(getPurchaseOrderActivity);
  const manage = useServerFn(managePurchaseOrder);
  const convert = useServerFn(convertPurchaseOrderToBill);
  const save = useServerFn(savePurchaseOrder);
  const receive = useServerFn(receivePurchaseOrder);
  const reverse = useServerFn(reversePurchaseReceipt);
  const confirmSupplier = useServerFn(recordPurchaseOrderSupplierConfirmation);
  const inspect = useServerFn(inspectPurchaseOrderReceipt);
  const reverseInspection = useServerFn(reversePurchaseOrderReceiptInspection);
  const getConfig = useServerFn(getOrganisationConfig);
  const createReturn = useServerFn(createPurchaseOrderReturn);
  const reverseReturn = useServerFn(reversePurchaseOrderReturn);
  const [action, setAction] = useState<OrderAction | null>(null);
  const [comment, setComment] = useState("");
  const [metadataOpen, setMetadataOpen] = useState(false);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [supplierConfirmationOpen, setSupplierConfirmationOpen] = useState(false);
  const [supplierAcknowledgedOn, setSupplierAcknowledgedOn] = useState(todayDate);
  const [supplierReference, setSupplierReference] = useState("");
  const [confirmedQuantities, setConfirmedQuantities] = useState<Record<string, string>>({});
  const [promisedDates, setPromisedDates] = useState<Record<string, string>>({});
  const [inspectionReceiptId, setInspectionReceiptId] = useState<string | null>(null);
  const [inspectionAccepted, setInspectionAccepted] = useState<Record<string, string>>({});
  const [inspectionReversalId, setInspectionReversalId] = useState<string | null>(null);
  const [inspectionReversalReason, setInspectionReversalReason] = useState("");
  const [returnOpen, setReturnOpen] = useState(false);
  const [receiptDate, setReceiptDate] = useState(todayDate);
  const [reference, setReference] = useState("");
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [returnReceiptId, setReturnReceiptId] = useState("");
  const [returnDate, setReturnDate] = useState(todayDate);
  const [returnReference, setReturnReference] = useState("");
  const [returnReason, setReturnReason] = useState("");
  const [returnQuantities, setReturnQuantities] = useState<Record<string, string>>({});
  const receiptRequest = useRef(crypto.randomUUID());
  const supplierConfirmationRequest = useRef(crypto.randomUUID());
  const inspectionRequest = useRef(crypto.randomUUID());
  const inspectionReversalRequest = useRef(crypto.randomUUID());
  const duplicateRequest = useRef(crypto.randomUUID());
  const reversalRequest = useRef(crypto.randomUUID());
  const [reversalId, setReversalId] = useState<string | null>(null);
  const [reversalReason, setReversalReason] = useState("");
  const returnRequest = useRef(crypto.randomUUID());
  const returnReversalRequest = useRef(crypto.randomUUID());
  const [returnReversalId, setReturnReversalId] = useState<string | null>(null);
  const [returnReversalReason, setReturnReversalReason] = useState("");
  const query = useQuery({
    queryKey: ["purchase-order", companyId, orderId],
    queryFn: () => fetchOrder({ data: { companyId, orderId } }),
  });
  const activity = useQuery({
    queryKey: ["purchase-order-activity", companyId, orderId],
    queryFn: () => fetchActivity({ data: { companyId, orderId } }),
  });
  const purchasesConfig = useQuery({
    queryKey: ["organisation-config", companyId, "purchases"],
    queryFn: () => getConfig({ data: { companyId, category: "purchases" } }),
  });
  const fourWayMatching =
    purchasesConfig.data?.document["four_way_matching"] === true &&
    purchasesConfig.data?.document["three_way_matching"] === true;
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["purchase-order", companyId, orderId] }),
      queryClient.invalidateQueries({ queryKey: ["purchase-order-activity", companyId, orderId] }),
      queryClient.invalidateQueries({ queryKey: ["orders", companyId] }),
      queryClient.invalidateQueries({ queryKey: ["bills", companyId] }),
      queryClient.invalidateQueries({
        queryKey: ["printable-document", companyId, "purchase_order", orderId],
      }),
    ]);
  };
  const failure = async (error: unknown) => {
    toast.error(friendlyAuthError(error));
    await refresh();
  };
  const actionMutation = useMutation({
    mutationFn: (selected: OrderAction) =>
      manage({
        data: {
          companyId,
          orderId,
          version: query.data!.version,
          action: selected,
          payload: { comment },
        },
      }),
    onSuccess: async (_, selected) => {
      setAction(null);
      setComment("");
      await refresh();
      toast.success(
        selected === "send"
          ? "Marked as sent. Supplier delivery is recorded separately."
          : "Purchase order updated",
      );
    },
    onError: failure,
  });
  const convertMutation = useMutation({
    mutationFn: () => convert({ data: { companyId, orderId } }),
    onSuccess: async (result) => {
      await refresh();
      toast.success("Draft bill created from unbilled received goods");
      navigate({ to: "/purchases/bills/$billId", params: { billId: result.billId } });
    },
    onError: failure,
  });
  const duplicateMutation = useMutation({
    mutationFn: () =>
      save({
        data: {
          companyId,
          ...purchaseOrderCopyInput(query.data!, todayDate(), duplicateRequest.current),
        },
      }),
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: ["orders", companyId] });
      toast.success("New draft created from ordered items");
      navigate({ to: "/purchases/orders/$orderId", params: { orderId: result.id } });
    },
    onError: failure,
  });
  const receiveMutation = useMutation({
    mutationFn: () =>
      receive({
        data: {
          companyId,
          orderId,
          requestId: receiptRequest.current,
          receiptDate,
          reference,
          lines: Object.entries(quantities)
            .filter(([, value]) => Number(value) > 0)
            .map(([lineId, value]) => ({ lineId, receiveQuantity: Number(value) })),
        },
      }),
    onSuccess: async () => {
      setReceiptOpen(false);
      receiptRequest.current = crypto.randomUUID();
      setQuantities({});
      setReference("");
      await refresh();
      toast.success("Goods receipt recorded");
    },
    onError: failure,
  });
  const supplierConfirmationMutation = useMutation({
    mutationFn: () =>
      confirmSupplier({
        data: {
          companyId,
          orderId,
          requestId: supplierConfirmationRequest.current,
          acknowledgedOn: supplierAcknowledgedOn,
          supplierReference,
          lines: Object.entries(confirmedQuantities)
            .filter(([, value]) => Number(value) > 0)
            .map(([lineId, value]) => ({
              lineId,
              confirmedQuantity: Number(value),
              deliveryDate: promisedDates[lineId] || null,
            })),
        },
      }),
    onSuccess: async () => {
      setSupplierConfirmationOpen(false);
      supplierConfirmationRequest.current = crypto.randomUUID();
      setConfirmedQuantities({});
      setPromisedDates({});
      await refresh();
      toast.success("Supplier confirmation recorded in order activity");
    },
    onError: failure,
  });
  const reverseMutation = useMutation({
    mutationFn: () =>
      reverse({
        data: {
          companyId,
          orderId,
          receiptId: reversalId!,
          requestId: reversalRequest.current,
          reason: reversalReason,
        },
      }),
    onSuccess: async () => {
      setReversalId(null);
      setReversalReason("");
      reversalRequest.current = crypto.randomUUID();
      await refresh();
      toast.success("Receipt reversed");
    },
    onError: failure,
  });
  const inspectionMutation = useMutation({
    mutationFn: () => {
      const receipt = activity.data?.receipts.find((item) => item.id === inspectionReceiptId);
      if (!receipt) throw new Error("Receipt not found. Reload the order and try again.");
      return inspect({
        data: {
          companyId,
          orderId,
          receiptId: receipt.id,
          requestId: inspectionRequest.current,
          lines: receipt.lines.map((line) => {
            const acceptedQuantity = Number(inspectionAccepted[line.line_id] ?? line.quantity);
            return {
              lineId: line.line_id,
              acceptedQuantity,
              rejectedQuantity: Number(line.quantity) - acceptedQuantity,
            };
          }),
        },
      });
    },
    onSuccess: async () => {
      setInspectionReceiptId(null);
      setInspectionAccepted({});
      inspectionRequest.current = crypto.randomUUID();
      await refresh();
      toast.success("Quality inspection recorded");
    },
    onError: failure,
  });
  const reverseInspectionMutation = useMutation({
    mutationFn: () =>
      reverseInspection({
        data: {
          companyId,
          orderId,
          receiptId: inspectionReversalId!,
          requestId: inspectionReversalRequest.current,
          reason: inspectionReversalReason,
        },
      }),
    onSuccess: async () => {
      setInspectionReversalId(null);
      setInspectionReversalReason("");
      inspectionReversalRequest.current = crypto.randomUUID();
      await refresh();
      toast.success("Quality inspection reversed");
    },
    onError: failure,
  });
  const returnMutation = useMutation({
    mutationFn: () =>
      createReturn({
        data: {
          companyId,
          orderId,
          requestId: returnRequest.current,
          returnDate,
          reference: returnReference,
          reason: returnReason,
          lines: Object.entries(returnQuantities)
            .filter(([, value]) => Number(value) > 0)
            .map(([lineId, value]) => ({
              lineId,
              receiptId: returnReceiptId,
              quantity: Number(value),
            })),
        },
      }),
    onSuccess: async () => {
      setReturnOpen(false);
      returnRequest.current = crypto.randomUUID();
      setReturnQuantities({});
      setReturnReference("");
      setReturnReason("");
      await refresh();
      toast.success("Supplier return recorded; billable quantity reduced. No journal was posted.");
    },
    onError: failure,
  });
  const reverseReturnMutation = useMutation({
    mutationFn: () =>
      reverseReturn({
        data: {
          companyId,
          orderId,
          returnId: returnReversalId!,
          requestId: returnReversalRequest.current,
          reason: returnReversalReason,
        },
      }),
    onSuccess: async () => {
      setReturnReversalId(null);
      setReturnReversalReason("");
      returnReversalRequest.current = crypto.randomUUID();
      await refresh();
      toast.success("Supplier return reversed");
    },
    onError: failure,
  });
  if (query.isPending) return <LoadingState />;
  if (query.isError) {
    return <QueryErrorState queries={[query]} title="Could not load purchase order" />;
  }
  if (!query.isSuccess) return <LoadingState />;
  const order = query.data;
  if (!order)
    return (
      <EmptyState
        title="Purchase order unavailable"
        description="Refresh the purchase orders list."
      />
    );
  const currency = order.currency_code.trim();
  const approval = order.approval_state;
  const draft = order.status === "draft";
  const controlsAvailable = Boolean(approval);
  const editable = draft && ["draft", "rejected"].includes(approval ?? "");
  const receivable = ["sent", "partially_received"].includes(order.status);
  const pending =
    actionMutation.isPending ||
    convertMutation.isPending ||
    supplierConfirmationMutation.isPending ||
    receiveMutation.isPending ||
    reverseMutation.isPending ||
    inspectionMutation.isPending ||
    reverseInspectionMutation.isPending ||
    returnMutation.isPending ||
    reverseReturnMutation.isPending ||
    duplicateMutation.isPending;
  const lines = [...order.purchase_order_lines].sort((a, b) => a.line_no - b.line_no);
  const outstanding = lines.reduce(
    (total, line) =>
      total +
      remainingToReceive({
        lineId: line.id,
        orderedQuantity: Number(line.quantity),
        quantityReceived: Number(line.quantity_received ?? 0),
      }),
    0,
  );
  const billable = lines.reduce(
    (total, line) =>
      total +
      billableQuantity({
        orderedQuantity: Number(line.quantity),
        quantityReceived: fourWayMatching
          ? Number(line.quantity_accepted ?? 0)
          : Number(line.quantity_received ?? 0),
        quantityBilled: Number(line.quantity_billed ?? 0),
      }),
    0,
  );
  const isLate = isPurchaseOrderLate({
    status: order.status,
    expectedDeliveryDate: order.expected_delivery_date ?? null,
    outstandingQuantity: outstanding,
    today: todayDate(),
  });
  const canDecide =
    can("purchases.authorise") &&
    approval === "pending" &&
    order.submitted_by !== user.id &&
    order.created_by !== user.id;
  const receiptValid =
    receiptDate &&
    Object.entries(quantities).some(([, value]) => Number(value) > 0) &&
    Object.entries(quantities).every(([id, value]) => {
      const quantity = Number(value || 0);
      const line = lines.find((row) => row.id === id);
      return (
        line &&
        Number.isFinite(quantity) &&
        quantity >= 0 &&
        quantity === Number(quantity.toFixed(6)) &&
        quantity <=
          remainingToReceive({
            lineId: id,
            orderedQuantity: Number(line.quantity),
            quantityReceived: Number(line.quantity_received ?? 0),
          })
      );
    });
  const selectedInspectionReceipt = (activity.data?.receipts ?? []).find(
    (receipt) => receipt.id === inspectionReceiptId,
  );
  const inspectionValid = Boolean(
    selectedInspectionReceipt &&
    selectedInspectionReceipt.lines.length > 0 &&
    selectedInspectionReceipt.lines.every((line) => {
      const accepted = Number(inspectionAccepted[line.line_id] ?? line.quantity);
      return (
        Number.isFinite(accepted) &&
        accepted >= 0 &&
        accepted <= Number(line.quantity) &&
        accepted === Number(accepted.toFixed(6))
      );
    }),
  );
  const receiptsAvailableForReturn = (activity.data?.receipts ?? []).filter(
    (receipt) => !receipt.reversed_at,
  );
  const selectedReturnReceipt = receiptsAvailableForReturn.find(
    (receipt) => receipt.id === returnReceiptId,
  );
  const returnableLines = selectedReturnReceipt
    ? lines
        .map((line) => {
          const sourceQuantity = selectedReturnReceipt.lines
            .filter((receiptLine) => receiptLine.line_id === line.id)
            .reduce((total, receiptLine) => total + Number(receiptLine.quantity), 0);
          const previouslyReturned = (activity.data?.returns ?? [])
            .filter((record) => !record.reversed_at)
            .flatMap((record) => record.lines)
            .filter(
              (returnLine) =>
                returnLine.receipt_id === selectedReturnReceipt.id &&
                returnLine.line_id === line.id,
            )
            .reduce((total, returnLine) => total + Number(returnLine.quantity), 0);
          return {
            line,
            maximum: returnablePurchaseOrderQuantity({
              sourceReceiptQuantity: sourceQuantity,
              previouslyReturnedQuantity: previouslyReturned,
              quantityReceived: Number(line.quantity_received ?? 0),
              quantityBilled: Number(line.quantity_billed ?? 0),
            }),
          };
        })
        .filter(({ maximum }) => maximum > 0)
    : [];
  const returnValid =
    returnDate &&
    returnReason.trim().length >= 3 &&
    Boolean(selectedReturnReceipt) &&
    Object.entries(returnQuantities).some(([, value]) => Number(value) > 0) &&
    Object.entries(returnQuantities).every(([lineId, value]) => {
      const quantity = Number(value || 0);
      const target = returnableLines.find(({ line }) => line.id === lineId);
      return (
        target &&
        Number.isFinite(quantity) &&
        quantity >= 0 &&
        quantity === Number(quantity.toFixed(6)) &&
        quantity <= target.maximum
      );
    });
  const openAction = (selected: OrderAction) => {
    setComment("");
    setAction(selected);
  };
  const openReceipt = () => {
    receiptRequest.current = crypto.randomUUID();
    setReceiptDate(todayDate());
    setReference("");
    setQuantities({});
    setReceiptOpen(true);
  };
  const receiptChange = (id: string, value: string) => {
    receiptRequest.current = crypto.randomUUID();
    setQuantities((current) => ({ ...current, [id]: value }));
  };
  const openReturn = () => {
    returnRequest.current = crypto.randomUUID();
    returnReversalRequest.current = crypto.randomUUID();
    setReturnDate(todayDate());
    setReturnReceiptId(receiptsAvailableForReturn[0]?.id ?? "");
    setReturnReference("");
    setReturnReason("");
    setReturnQuantities({});
    setReturnOpen(true);
  };
  return (
    <>
      <RecordWorkspace
        title={order.order_number || "Purchase order"}
        description={`${order.contacts?.name ?? "Supplier"} · ${fmt.date(order.order_date)} · ${currency}`}
        breadcrumbs={[
          { label: "Purchases", to: "/purchases" },
          { label: "Purchase orders", to: "/purchases/orders" },
          { label: order.order_number || "Purchase order" },
        ]}
        meta={
          <div className="flex flex-wrap gap-2">
            <StatusBadge status={order.status} />
            {approval ? (
              <StatusBadge status={approval === "pending" ? "awaiting_approval" : approval} />
            ) : null}
          </div>
        }
        insights={
          <WorkspaceInsights
            title="Order overview"
            facts={[
              { label: "Order total", value: fmt.money(order.total_minor, currency) },
              {
                label: "Expected delivery",
                value: order.expected_delivery_date
                  ? fmt.date(order.expected_delivery_date)
                  : "Not scheduled",
              },
              {
                label: "Supplier acknowledgement",
                value: order.acknowledged_on
                  ? fmt.date(order.acknowledged_on)
                  : "Awaiting acknowledgement",
              },
              { label: "Remaining to receive", value: formatQuantity(outstanding) },
              { label: "Received, unbilled", value: formatQuantity(billable) },
            ]}
            links={[
              {
                label: order.contacts?.name ?? "Supplier",
                to: "/contacts/$contactId",
                params: { contactId: order.contact_id },
                hint: "Open supplier contact",
              },
              {
                label: "All purchase orders",
                to: "/purchases/orders",
                hint: "Return to order workspace",
              },
            ]}
            footer="Order approval and receiving do not post to the ledger."
          />
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link to="/purchases/orders">All orders</Link>
            </Button>
            <RecordDiscussButton
              companyId={companyId}
              recordType="purchase_order"
              recordId={orderId}
              title={order.order_number ? `PO ${order.order_number}` : "Purchase order discussion"}
              label="Discuss"
            />
            {can("purchases.draft") ? (
              <Button
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() => duplicateMutation.mutate()}
              >
                Duplicate as draft
              </Button>
            ) : null}
          </div>
        }
      >
        <nav
          aria-label="Purchase order sections"
          className="-mx-1 flex min-w-0 gap-2 overflow-x-auto px-1 pb-2 print:hidden"
        >
          {[
            ["Overview", "po-overview"],
            ["Items", "po-items"],
            ["Receipts", "po-receipts"],
            ["Returns", "po-returns"],
            ["Bills", "po-bills"],
            ["Documents", "po-documents"],
            ["Activity", "po-activity"],
            ["Audit history", "po-audit-history"],
          ].map(([label, target]) => (
            <a
              key={target}
              href={`#${target}`}
              className="shrink-0 rounded-md border px-3 py-2 text-sm font-medium text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {label}
            </a>
          ))}
        </nav>
        {!controlsAvailable ? (
          <Alert className="mb-4">
            <AlertTitle>Order controls unavailable</AlertTitle>
            <AlertDescription>
              The purchase-order lifecycle migration must be applied before approval or fulfilment
              actions are available.
            </AlertDescription>
          </Alert>
        ) : null}
        {isLate ? (
          <Alert className="mb-4">
            <AlertTitle>Delivery overdue</AlertTitle>
            <AlertDescription>
              Goods remain outstanding after the promised delivery date. Follow up with the supplier
              and update the delivery plan.
            </AlertDescription>
          </Alert>
        ) : null}
        {approval === "rejected" ? (
          <Alert className="mb-4">
            <AlertTitle>Approval declined</AlertTitle>
            <AlertDescription>
              {order.approval_comment || "Review the order and submit a revised draft."}
            </AlertDescription>
          </Alert>
        ) : null}
        <div className="mb-5 flex flex-wrap gap-2 print:hidden">
          {can("purchases.draft") && editable ? (
            <>
              <Button variant="outline" size="sm" asChild>
                <Link to="/purchases/orders/new" search={{ edit: orderId }}>
                  Edit items
                </Link>
              </Button>
              <Button size="sm" disabled={pending} onClick={() => openAction("submit")}>
                Submit for approval
              </Button>
            </>
          ) : null}
          {canDecide ? (
            <>
              <Button size="sm" disabled={pending} onClick={() => openAction("approve")}>
                Approve order
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={() => openAction("reject")}
              >
                Reject order
              </Button>
            </>
          ) : null}
          {approval === "pending" && order.submitted_by === user.id ? (
            <p className="self-center text-sm text-muted-foreground">
              Another authorised user must review your order.
            </p>
          ) : null}
          {can("purchases.draft") &&
          draft &&
          ["pending", "approved", "rejected"].includes(approval ?? "") ? (
            <Button
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() => openAction("reset")}
            >
              Return to draft
            </Button>
          ) : null}
          {can("purchases.draft") && draft && approval === "approved" ? (
            <Button size="sm" disabled={pending} onClick={() => openAction("send")}>
              Mark as sent
            </Button>
          ) : null}
          {can("purchases.draft") &&
          controlsAvailable &&
          !["cancelled", "billed"].includes(order.status) ? (
            <Button
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() => setMetadataOpen(true)}
            >
              Delivery &amp; terms
            </Button>
          ) : null}
          {can("purchases.draft") &&
          controlsAvailable &&
          ["sent", "partially_received"].includes(order.status) ? (
            <Button
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() => {
                setSupplierAcknowledgedOn(order.acknowledged_on || todayDate());
                setSupplierReference(order.supplier_reference || "");
                setConfirmedQuantities(
                  Object.fromEntries(
                    lines.map((line) => [
                      line.id,
                      String(
                        remainingToReceive({
                          lineId: line.id,
                          orderedQuantity: Number(line.quantity),
                          quantityReceived: Number(line.quantity_received ?? 0),
                        }),
                      ),
                    ]),
                  ),
                );
                setPromisedDates({});
                supplierConfirmationRequest.current = crypto.randomUUID();
                setSupplierConfirmationOpen(true);
              }}
            >
              Record supplier confirmation
            </Button>
          ) : null}
          {can("purchases.draft") && controlsAvailable && receivable && outstanding > 0 ? (
            <Button variant="outline" size="sm" disabled={pending} onClick={openReceipt}>
              Record receipt
            </Button>
          ) : null}
          {can("purchases.draft") &&
          controlsAvailable &&
          receivable &&
          receiptsAvailableForReturn.length > 0 &&
          lines.some(
            (line) => Number(line.quantity_received ?? 0) > Number(line.quantity_billed ?? 0),
          ) ? (
            <Button variant="outline" size="sm" disabled={pending} onClick={openReturn}>
              Return unbilled goods
            </Button>
          ) : null}
          {can("purchases.draft") && controlsAvailable && receivable && billable > 0 ? (
            <Button size="sm" disabled={pending} onClick={() => convertMutation.mutate()}>
              Bill received goods
            </Button>
          ) : null}
          {can("purchases.draft") &&
          controlsAvailable &&
          !["cancelled", "billed"].includes(order.status) &&
          lines.every(
            (line) =>
              Number(line.quantity_received ?? 0) === 0 && Number(line.quantity_billed ?? 0) === 0,
          ) ? (
            <Button
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() => openAction("cancel")}
            >
              Cancel order
            </Button>
          ) : null}
        </div>
        <section
          id="po-overview"
          aria-label="Supplier fulfilment"
          className="mb-5 grid gap-4 rounded-lg border p-4 sm:grid-cols-2"
        >
          <div>
            <h2 className="font-medium">Supplier reference</h2>
            <p className="mt-1 text-sm">{order.supplier_reference || "Not provided"}</p>
          </div>
          <div>
            <h2 className="font-medium">Delivery address</h2>
            <p className="mt-1 whitespace-pre-wrap text-sm">
              {order.delivery_address || "Not provided"}
            </p>
          </div>
          {order.terms ? (
            <div className="sm:col-span-2">
              <h2 className="font-medium">Terms</h2>
              <p className="mt-1 whitespace-pre-wrap text-sm">{order.terms}</p>
            </div>
          ) : null}
        </section>
        <section id="po-items" aria-label="Purchase order items" className="scroll-mt-4">
          <TableCard>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Description</TableHead>
                  <TableHead className="text-right">Ordered</TableHead>
                  <TableHead className="text-right">Received</TableHead>
                  <TableHead className="text-right">Billed</TableHead>
                  <TableHead className="text-right">To receive</TableHead>
                  <TableHead className="text-right">Unit price</TableHead>
                  <TableHead className="text-right">Discount</TableHead>
                  <TableHead className="text-right">Net</TableHead>
                  <TableHead className="text-right">Tax</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {lines.map((line) => (
                  <TableRow key={line.id}>
                    <TableCell>{line.description}</TableCell>
                    <TableCell className="text-right">
                      {formatQuantity(Number(line.quantity))}
                    </TableCell>
                    <TableCell className="text-right">
                      {formatQuantity(Number(line.quantity_received ?? 0))}
                    </TableCell>
                    <TableCell className="text-right">
                      {formatQuantity(Number(line.quantity_billed ?? 0))}
                    </TableCell>
                    <TableCell className="text-right">
                      {formatQuantity(
                        remainingToReceive({
                          lineId: line.id,
                          orderedQuantity: Number(line.quantity),
                          quantityReceived: Number(line.quantity_received ?? 0),
                        }),
                      )}
                    </TableCell>
                    <TableCell className="money">
                      {fmt.money(line.unit_price_minor, currency)}
                    </TableCell>
                    <TableCell className="money">
                      {fmt.money(impliedDiscountMinor(line), currency)}
                    </TableCell>
                    <TableCell className="money">{fmt.money(line.net_minor, currency)}</TableCell>
                    <TableCell className="money">
                      {fmt.money(line.tax_minor, currency)}{" "}
                      <span className="text-xs text-muted-foreground">
                        ({fmt.percentBps(line.tax_rate_bps)})
                      </span>
                    </TableCell>
                    <TableCell className="money">
                      {fmt.money(BigInt(line.net_minor) + BigInt(line.tax_minor), currency)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableCard>
        </section>
        <div className="my-5 flex justify-end">
          <TotalsSummary
            aria-label="Purchase order totals"
            lines={[
              {
                id: "subtotal",
                label: "Subtotal",
                value: fmt.money(order.subtotal_minor, currency),
              },
              {
                id: "tax",
                label: "Tax",
                value: fmt.money(order.tax_minor, currency),
                emphasis: "muted",
              },
              {
                id: "total",
                label: `Total (${currency})`,
                value: fmt.money(order.total_minor, currency),
                emphasis: "total",
              },
            ]}
          />
        </div>
        {order.memo ? (
          <section className="my-4 rounded-md border p-4">
            <h2 className="mb-2 font-medium">Supplier instructions</h2>
            <p className="whitespace-pre-wrap text-sm">{order.memo}</p>
          </section>
        ) : null}
        <section
          id="po-activity"
          className="my-6 space-y-3 scroll-mt-4"
          aria-label="Order activity"
        >
          <h2 className="font-semibold">Receipts, bills &amp; history</h2>
          {activity.isPending ? (
            <p className="text-sm text-muted-foreground">Loading activity…</p>
          ) : activity.isError ? (
            <QueryErrorState queries={[activity]} title="Could not load order activity" />
          ) : !activity.isSuccess ? (
            <p className="text-sm text-muted-foreground">Loading activity…</p>
          ) : (
            <>
              <h3 id="po-receipts" className="scroll-mt-4 text-sm font-medium">
                Goods receipts
              </h3>
              {activity.data?.receipts.length ? (
                <ul className="divide-y rounded-lg border">
                  {activity.data.receipts.map((receipt) => (
                    <li key={receipt.id} className="p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm">
                          <strong>{receipt.reference || "Goods receipt"}</strong> ·{" "}
                          {fmt.date(receipt.receipt_date)}
                          {receipt.reversed_at ? " · Reversed" : ""}
                        </p>
                        {can("purchases.draft") && !receipt.reversed_at ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={pending}
                            onClick={() => {
                              reversalRequest.current = crypto.randomUUID();
                              setReversalReason("");
                              setReversalId(receipt.id);
                            }}
                          >
                            Reverse receipt
                          </Button>
                        ) : null}
                        {fourWayMatching &&
                        can("purchases.authorise") &&
                        !receipt.reversed_at &&
                        !receipt.inspection ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={pending || inspectionMutation.isPending}
                            onClick={() => {
                              inspectionRequest.current = crypto.randomUUID();
                              setInspectionAccepted(
                                Object.fromEntries(
                                  receipt.lines.map((line) => [
                                    line.line_id,
                                    String(line.quantity),
                                  ]),
                                ),
                              );
                              setInspectionReceiptId(receipt.id);
                            }}
                          >
                            Inspect quality
                          </Button>
                        ) : null}
                        {receipt.inspection ? (
                          <>
                            <StatusBadge
                              status={receipt.inspection.reversed_at ? "reversed" : "inspected"}
                            />
                            {!receipt.inspection.reversed_at && can("purchases.authorise") ? (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={pending || reverseInspectionMutation.isPending}
                                onClick={() => {
                                  inspectionReversalRequest.current = crypto.randomUUID();
                                  setInspectionReversalReason("");
                                  setInspectionReversalId(receipt.id);
                                }}
                              >
                                Reverse inspection
                              </Button>
                            ) : null}
                          </>
                        ) : null}
                      </div>
                      <ul className="mt-2 text-sm text-muted-foreground">
                        {receipt.lines.map((line) => (
                          <li key={line.line_id}>
                            {lines.find((row) => row.id === line.line_id)?.description ??
                              "Order line"}
                            : {formatQuantity(Number(line.quantity))}
                          </li>
                        ))}
                      </ul>
                      {receipt.inspection && !receipt.inspection.reversed_at ? (
                        <ul className="mt-2 text-sm text-muted-foreground">
                          {receipt.inspection.lines.map((line) => (
                            <li key={line.lineId}>
                              {lines.find((row) => row.id === line.lineId)?.description ??
                                "Order line"}
                              : {formatQuantity(Number(line.acceptedQuantity))} accepted,{" "}
                              {formatQuantity(Number(line.rejectedQuantity))} rejected
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {receipt.reversal_reason ? (
                        <p className="mt-2 text-sm">Reason: {receipt.reversal_reason}</p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">No receipt documents recorded.</p>
              )}
              <h3 id="po-returns" className="scroll-mt-4 pt-2 text-sm font-medium">
                Supplier returns
              </h3>
              {(activity.data?.returns ?? []).length ? (
                <ul className="divide-y rounded-lg border">
                  {(activity.data?.returns ?? []).map((record) => (
                    <li key={record.id} className="space-y-2 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm">
                          <strong>{record.reference || "Supplier return"}</strong> ·{" "}
                          {fmt.date(record.return_date)}
                          {record.reversed_at ? " · Reversed" : ""}
                        </p>
                        {can("purchases.draft") &&
                        !record.reversed_at &&
                        !["cancelled", "billed"].includes(order.status) ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={pending}
                            onClick={() => {
                              returnReversalRequest.current = crypto.randomUUID();
                              setReturnReversalReason("");
                              setReturnReversalId(record.id);
                            }}
                          >
                            Reverse return
                          </Button>
                        ) : null}
                      </div>
                      <ul className="text-sm text-muted-foreground">
                        {record.lines.map((returnLine, index) => (
                          <li key={`${record.id}-${returnLine.line_id}-${index}`}>
                            {lines.find((line) => line.id === returnLine.line_id)?.description ??
                              "Order line"}
                            : {formatQuantity(Number(returnLine.quantity))}
                          </li>
                        ))}
                      </ul>
                      <p className="text-sm">Reason: {record.reason}</p>
                      {record.reversal_reason ? (
                        <p className="text-sm">Reversal reason: {record.reversal_reason}</p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">No supplier returns recorded.</p>
              )}
              <h3 id="po-bills" className="scroll-mt-4 pt-2 text-sm font-medium">
                Linked bills
              </h3>
              {activity.data?.bills.length ? (
                <ul className="divide-y rounded-lg border">
                  {activity.data.bills.map((bill) => (
                    <li key={bill.id} className="flex flex-wrap justify-between gap-2 p-3 text-sm">
                      <Link
                        className="text-primary underline"
                        to="/purchases/bills/$billId"
                        params={{ billId: bill.id }}
                      >
                        {bill.bill_number || "Draft bill"}
                      </Link>
                      <span>
                        {fmt.date(bill.bill_date)} · {bill.status.replaceAll("_", " ")} ·{" "}
                        {fmt.money(bill.total_minor, bill.currency_code)}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">No bills created from this order.</p>
              )}
              <h3 id="po-audit-history" className="scroll-mt-4 pt-2 text-sm font-medium">
                Audit history
              </h3>
              {activity.data?.history.length ? (
                <ol className="divide-y rounded-lg border">
                  {activity.data.history.map((event) => (
                    <li key={event.id} className="flex flex-wrap justify-between gap-2 p-3 text-sm">
                      <span>
                        {event.action === "supplier_confirmation"
                          ? `Supplier confirmation · ${String(event.details["supplier_reference"] || "No supplier reference")} · acknowledged ${String(event.details["acknowledged_on"] || "date not recorded")}`
                          : event.action.replaceAll("_", " ").replaceAll(".", " ")}
                        {event.action === "supplier_confirmation" &&
                        Array.isArray(event.details["lines"]) ? (
                          <span className="mt-1 block text-xs text-muted-foreground">
                            {event.details["lines"]
                              .map((line) => {
                                if (!line || typeof line !== "object" || Array.isArray(line))
                                  return "";
                                const detail = line as Record<string, unknown>;
                                const orderLine = lines.find(
                                  (item) => item.id === detail["lineId"],
                                );
                                return `${orderLine?.description || "Order line"}: ${String(detail["confirmedQuantity"])} confirmed${detail["deliveryDate"] ? ` · due ${String(detail["deliveryDate"])}` : ""}`;
                              })
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        ) : null}
                      </span>
                      <time dateTime={event.created_at} className="text-muted-foreground">
                        {fmt.dateTime(event.created_at)}
                      </time>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-sm text-muted-foreground">No activity recorded.</p>
              )}
            </>
          )}
        </section>
        <section id="po-documents" aria-label="Purchase order documents" className="scroll-mt-4">
          <DocumentActions kind="purchase_order" id={orderId} />
          <DocumentRecordPanel entityType="purchase_order" entityId={orderId} audience="supplier" />
        </section>
      </RecordWorkspace>
      <Dialog
        open={action !== null}
        onOpenChange={(open) => {
          if (!open && !actionMutation.isPending) setAction(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{action ? actionLabels[action] : "Order action"}</DialogTitle>
            <DialogDescription>
              {action === "send"
                ? "Record that this approved order was sent to the supplier. Use Send & share to email the order and inspect delivery outcomes."
                : action === "cancel"
                  ? "This order remains in the audit history. Cancel only when there are no received or billed goods. Supplier notification is separate."
                  : action === "reset"
                    ? "Approval will be cleared so you can revise the draft. The revised order must be approved again."
                    : "Your decision is recorded in the order audit history. A submitted order must be approved by another authorised user."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="order-action-comment">
              {action === "reject" || action === "cancel"
                ? "Reason (required)"
                : "Comment (optional)"}
            </Label>
            <Textarea
              id="order-action-comment"
              value={comment}
              maxLength={2000}
              disabled={actionMutation.isPending}
              onChange={(e) => setComment(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={actionMutation.isPending}
              onClick={() => setAction(null)}
            >
              Back
            </Button>
            <Button
              disabled={
                pending ||
                ((action === "reject" || action === "cancel") && comment.trim().length < 3)
              }
              onClick={() => action && actionMutation.mutate(action)}
            >
              {actionMutation.isPending ? "Saving…" : action ? actionLabels[action] : "Confirm"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={receiptOpen}
        onOpenChange={(open) => {
          if (!receiveMutation.isPending) setReceiptOpen(open);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Record goods receipt</DialogTitle>
            <DialogDescription>
              Enter the additional quantities received. Leave items that have not arrived blank.
            </DialogDescription>
          </DialogHeader>
          <fieldset disabled={receiveMutation.isPending} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="receipt-date">Receipt date</Label>
                <Input
                  id="receipt-date"
                  type="date"
                  value={receiptDate}
                  max={todayDate()}
                  onChange={(e) => {
                    receiptRequest.current = crypto.randomUUID();
                    setReceiptDate(e.target.value);
                  }}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="receipt-reference">Delivery / receipt reference</Label>
                <Input
                  id="receipt-reference"
                  maxLength={120}
                  value={reference}
                  onChange={(e) => {
                    receiptRequest.current = crypto.randomUUID();
                    setReference(e.target.value);
                  }}
                />
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                receiptRequest.current = crypto.randomUUID();
                setQuantities(
                  Object.fromEntries(
                    lines.map((line) => [
                      line.id,
                      String(
                        remainingToReceive({
                          lineId: line.id,
                          orderedQuantity: Number(line.quantity),
                          quantityReceived: Number(line.quantity_received ?? 0),
                        }),
                      ),
                    ]),
                  ),
                );
              }}
            >
              Fill outstanding quantities
            </Button>
            {lines.map((line) => {
              const remaining = remainingToReceive({
                lineId: line.id,
                orderedQuantity: Number(line.quantity),
                quantityReceived: Number(line.quantity_received ?? 0),
              });
              return (
                <div key={line.id} className="grid grid-cols-[1fr_8rem] items-center gap-3">
                  <Label htmlFor={`receipt-${line.id}`}>
                    {line.description}
                    <span className="mt-1 block text-xs text-muted-foreground">
                      {formatQuantity(remaining)} remaining
                    </span>
                  </Label>
                  <Input
                    id={`receipt-${line.id}`}
                    inputMode="decimal"
                    value={quantities[line.id] ?? ""}
                    disabled={remaining === 0}
                    placeholder="0"
                    onChange={(e) => receiptChange(line.id, e.target.value)}
                  />
                </div>
              );
            })}
          </fieldset>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={receiveMutation.isPending}
              onClick={() => setReceiptOpen(false)}
            >
              Cancel
            </Button>
            <Button disabled={pending || !receiptValid} onClick={() => receiveMutation.mutate()}>
              {receiveMutation.isPending ? "Recording…" : "Record receipt"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={supplierConfirmationOpen}
        onOpenChange={(open) => {
          if (!supplierConfirmationMutation.isPending) setSupplierConfirmationOpen(open);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Record supplier confirmation</DialogTitle>
            <DialogDescription>
              Capture the supplier response received outside StreakBooks. This creates an audit
              record and updates the order delivery summary; it does not contact the supplier.
            </DialogDescription>
          </DialogHeader>
          <fieldset disabled={supplierConfirmationMutation.isPending} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="supplier-acknowledged-on">Acknowledged on</Label>
                <Input
                  id="supplier-acknowledged-on"
                  type="date"
                  max={todayDate()}
                  value={supplierAcknowledgedOn}
                  onChange={(event) => setSupplierAcknowledgedOn(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="supplier-ack-reference">Supplier confirmation reference</Label>
                <Input
                  id="supplier-ack-reference"
                  maxLength={200}
                  value={supplierReference}
                  onChange={(event) => setSupplierReference(event.target.value)}
                  placeholder="Optional"
                />
              </div>
            </div>
            <div className="space-y-2">
              <h3 className="text-sm font-medium">Confirmed quantities and delivery dates</h3>
              <div className="overflow-x-auto rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Order item</TableHead>
                      <TableHead>Outstanding</TableHead>
                      <TableHead>Confirmed</TableHead>
                      <TableHead>Promised delivery</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {lines.map((line) => {
                      const outstanding = remainingToReceive({
                        lineId: line.id,
                        orderedQuantity: Number(line.quantity),
                        quantityReceived: Number(line.quantity_received ?? 0),
                      });
                      return (
                        <TableRow key={line.id}>
                          <TableCell className="min-w-48">{line.description}</TableCell>
                          <TableCell>{formatQuantity(outstanding)}</TableCell>
                          <TableCell className="min-w-32">
                            <Input
                              aria-label={`${line.description} confirmed quantity`}
                              inputMode="decimal"
                              value={confirmedQuantities[line.id] ?? ""}
                              placeholder="0"
                              disabled={outstanding === 0}
                              onChange={(event) =>
                                setConfirmedQuantities((current) => ({
                                  ...current,
                                  [line.id]: event.target.value,
                                }))
                              }
                            />
                          </TableCell>
                          <TableCell className="min-w-44">
                            <Input
                              aria-label={`${line.description} promised delivery date`}
                              type="date"
                              min={todayDate()}
                              value={promisedDates[line.id] ?? ""}
                              disabled={outstanding === 0}
                              onChange={(event) =>
                                setPromisedDates((current) => ({
                                  ...current,
                                  [line.id]: event.target.value,
                                }))
                              }
                            />
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            </div>
          </fieldset>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={supplierConfirmationMutation.isPending}
              onClick={() => setSupplierConfirmationOpen(false)}
            >
              Cancel
            </Button>
            <Button
              disabled={
                pending ||
                !supplierAcknowledgedOn ||
                !Object.values(confirmedQuantities).some((value) => Number(value) > 0)
              }
              onClick={() => supplierConfirmationMutation.mutate()}
            >
              {supplierConfirmationMutation.isPending ? "Recording…" : "Record confirmation"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={reversalId !== null}
        onOpenChange={(open) => {
          if (!open && !reverseMutation.isPending) setReversalId(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reverse receipt</DialogTitle>
            <DialogDescription>
              Reverse the complete receipt when goods were recorded incorrectly. A receipt cannot be
              reversed if the remaining received quantity would be below billed quantity. Resolve
              linked draft bills first.
            </DialogDescription>
          </DialogHeader>
          <Label htmlFor="receipt-reversal-reason">Reason</Label>
          <Textarea
            id="receipt-reversal-reason"
            maxLength={2000}
            disabled={reverseMutation.isPending}
            value={reversalReason}
            onChange={(e) => {
              reversalRequest.current = crypto.randomUUID();
              setReversalReason(e.target.value);
            }}
          />
          <DialogFooter>
            <Button
              variant="outline"
              disabled={reverseMutation.isPending}
              onClick={() => setReversalId(null)}
            >
              Keep receipt
            </Button>
            <Button
              disabled={pending || reversalReason.trim().length < 3}
              onClick={() => reverseMutation.mutate()}
            >
              {reverseMutation.isPending ? "Reversing…" : "Reverse receipt"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={inspectionReceiptId !== null}
        onOpenChange={(open) => {
          if (!open && !inspectionMutation.isPending) setInspectionReceiptId(null);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Inspect received goods</DialogTitle>
            <DialogDescription>
              Record the accepted quantity for every receipt line. The remainder is recorded as
              rejected. Accepted quantities become eligible for purchase-order bills.
            </DialogDescription>
          </DialogHeader>
          <fieldset disabled={inspectionMutation.isPending} className="space-y-4">
            {selectedInspectionReceipt?.lines.map((line) => (
              <div key={line.line_id} className="grid grid-cols-[1fr_8rem] items-center gap-3">
                <Label htmlFor={`inspection-${line.line_id}`}>
                  {lines.find((row) => row.id === line.line_id)?.description ?? "Order line"}
                  <span className="mt-1 block text-xs text-muted-foreground">
                    {formatQuantity(Number(line.quantity))} received; accepted + rejected must equal
                    receipt
                  </span>
                </Label>
                <Input
                  id={`inspection-${line.line_id}`}
                  inputMode="decimal"
                  value={inspectionAccepted[line.line_id] ?? String(line.quantity)}
                  onChange={(event) => {
                    inspectionRequest.current = crypto.randomUUID();
                    setInspectionAccepted((current) => ({
                      ...current,
                      [line.line_id]: event.target.value,
                    }));
                  }}
                />
              </div>
            ))}
          </fieldset>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={inspectionMutation.isPending}
              onClick={() => setInspectionReceiptId(null)}
            >
              Cancel
            </Button>
            <Button
              disabled={pending || !inspectionValid}
              onClick={() => inspectionMutation.mutate()}
            >
              {inspectionMutation.isPending ? "Saving…" : "Record inspection"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={inspectionReversalId !== null}
        onOpenChange={(open) => {
          if (!open && !reverseInspectionMutation.isPending) setInspectionReversalId(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reverse quality inspection</DialogTitle>
            <DialogDescription>
              Reversal is audited. Void or correct any linked bill first, then reverse the receipt
              if needed.
            </DialogDescription>
          </DialogHeader>
          <Label htmlFor="inspection-reversal-reason">Reason</Label>
          <Textarea
            id="inspection-reversal-reason"
            maxLength={2000}
            disabled={reverseInspectionMutation.isPending}
            value={inspectionReversalReason}
            onChange={(event) => {
              inspectionReversalRequest.current = crypto.randomUUID();
              setInspectionReversalReason(event.target.value);
            }}
          />
          <DialogFooter>
            <Button
              variant="outline"
              disabled={reverseInspectionMutation.isPending}
              onClick={() => setInspectionReversalId(null)}
            >
              Keep inspection
            </Button>
            <Button
              disabled={pending || inspectionReversalReason.trim().length < 3}
              onClick={() => reverseInspectionMutation.mutate()}
            >
              {reverseInspectionMutation.isPending ? "Reversing…" : "Reverse inspection"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={returnOpen}
        onOpenChange={(open) => {
          if (!returnMutation.isPending) setReturnOpen(open);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Return unbilled goods</DialogTitle>
            <DialogDescription>
              Record quantities being sent back against a source receipt. This reduces billable
              received quantities but does not create a supplier credit, inventory movement, or
              journal entry. Handle posted bills through a supplier credit note.
            </DialogDescription>
          </DialogHeader>
          <fieldset disabled={returnMutation.isPending} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="po-return-source">Source receipt</Label>
                <RecordLookupSelect
                  id="po-return-source"
                  className="w-full"
                  value={returnReceiptId}
                  disabled={returnMutation.isPending}
                  aria-label="Source receipt"
                  onValueChange={(value) => {
                    returnRequest.current = crypto.randomUUID();
                    setReturnReceiptId(value);
                    setReturnQuantities({});
                  }}
                >
                  <option value="">Select a receipt</option>
                  {receiptsAvailableForReturn.map((receipt) => (
                    <option key={receipt.id} value={receipt.id}>
                      {receipt.reference || "Goods receipt"} · {fmt.date(receipt.receipt_date)}
                    </option>
                  ))}
                </RecordLookupSelect>
              </div>
              <div className="space-y-2">
                <Label htmlFor="po-return-date">Return date</Label>
                <Input
                  id="po-return-date"
                  type="date"
                  value={returnDate}
                  min={order.order_date}
                  max={todayDate()}
                  onChange={(event) => {
                    returnRequest.current = crypto.randomUUID();
                    setReturnDate(event.target.value);
                  }}
                />
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="po-return-reference">Supplier return reference</Label>
                <Input
                  id="po-return-reference"
                  maxLength={200}
                  value={returnReference}
                  onChange={(event) => {
                    returnRequest.current = crypto.randomUUID();
                    setReturnReference(event.target.value);
                  }}
                />
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="po-return-reason">Reason</Label>
                <Textarea
                  id="po-return-reason"
                  maxLength={2000}
                  value={returnReason}
                  onChange={(event) => {
                    returnRequest.current = crypto.randomUUID();
                    setReturnReason(event.target.value);
                  }}
                />
              </div>
            </div>
            <div className="space-y-3">
              {returnableLines.length ? (
                returnableLines.map(({ line, maximum }) => (
                  <div key={line.id} className="grid grid-cols-[1fr_8rem] items-center gap-3">
                    <Label htmlFor={`po-return-quantity-${line.id}`}>
                      {line.description}
                      <span className="mt-1 block text-xs text-muted-foreground">
                        Up to {formatQuantity(maximum)} unbilled units on this receipt
                      </span>
                    </Label>
                    <Input
                      id={`po-return-quantity-${line.id}`}
                      inputMode="decimal"
                      value={returnQuantities[line.id] ?? ""}
                      placeholder="0"
                      onChange={(event) => {
                        returnRequest.current = crypto.randomUUID();
                        setReturnQuantities((current) => ({
                          ...current,
                          [line.id]: event.target.value,
                        }));
                      }}
                    />
                  </div>
                ))
              ) : (
                <p className="text-sm text-muted-foreground">
                  Choose a receipt with unbilled quantities to return.
                </p>
              )}
            </div>
          </fieldset>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={returnMutation.isPending}
              onClick={() => setReturnOpen(false)}
            >
              Cancel
            </Button>
            <Button disabled={pending || !returnValid} onClick={() => returnMutation.mutate()}>
              {returnMutation.isPending ? "Recording…" : "Record return"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={returnReversalId !== null}
        onOpenChange={(open) => {
          if (!open && !reverseReturnMutation.isPending) setReturnReversalId(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reverse supplier return</DialogTitle>
            <DialogDescription>
              Reversing restores the unbilled quantity to this purchase order. The reason is
              retained in its audit history.
            </DialogDescription>
          </DialogHeader>
          <Label htmlFor="po-return-reversal-reason">Reason</Label>
          <Textarea
            id="po-return-reversal-reason"
            maxLength={2000}
            disabled={reverseReturnMutation.isPending}
            value={returnReversalReason}
            onChange={(event) => {
              returnReversalRequest.current = crypto.randomUUID();
              setReturnReversalReason(event.target.value);
            }}
          />
          <DialogFooter>
            <Button
              variant="outline"
              disabled={reverseReturnMutation.isPending}
              onClick={() => setReturnReversalId(null)}
            >
              Keep return
            </Button>
            <Button
              disabled={pending || returnReversalReason.trim().length < 3}
              onClick={() => reverseReturnMutation.mutate()}
            >
              {reverseReturnMutation.isPending ? "Reversing…" : "Reverse return"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {metadataOpen ? (
        <FulfilmentEditor
          order={order}
          companyId={companyId}
          onClose={() => setMetadataOpen(false)}
          onSaved={refresh}
        />
      ) : null}
    </>
  );
}

function FulfilmentEditor({
  order,
  companyId,
  onClose,
  onSaved,
}: {
  order: PurchaseOrderDetail;
  companyId: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const manage = useServerFn(managePurchaseOrder);
  const [supplierReference, setSupplierReference] = useState(order.supplier_reference ?? "");
  const [expectedDeliveryDate, setExpectedDeliveryDate] = useState(
    order.expected_delivery_date ?? "",
  );
  const [acknowledgedOn, setAcknowledgedOn] = useState(order.acknowledged_on ?? "");
  const [deliveryAddress, setDeliveryAddress] = useState(order.delivery_address ?? "");
  const [terms, setTerms] = useState(order.terms ?? "");
  const mutation = useMutation({
    mutationFn: () =>
      manage({
        data: {
          companyId,
          orderId: order.id,
          version: order.version,
          action: "metadata",
          payload: {
            supplierReference,
            expectedDeliveryDate: expectedDeliveryDate || null,
            acknowledgedOn: acknowledgedOn || null,
            deliveryAddress,
            terms,
          },
        },
      }),
    onSuccess: async () => {
      await onSaved();
      onClose();
      toast.success("Delivery details saved");
    },
    onError: (e) => toast.error(friendlyAuthError(e)),
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !mutation.isPending) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Delivery &amp; terms</DialogTitle>
          <DialogDescription>
            Record the supplier's confirmation and delivery plan.
          </DialogDescription>
        </DialogHeader>
        <fieldset disabled={mutation.isPending} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="po-supplier-reference">Supplier reference</Label>
            <Input
              id="po-supplier-reference"
              maxLength={120}
              value={supplierReference}
              onChange={(e) => setSupplierReference(e.target.value)}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="po-delivery-date">Expected delivery date</Label>
              <Input
                id="po-delivery-date"
                type="date"
                value={expectedDeliveryDate}
                onChange={(e) => setExpectedDeliveryDate(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="po-acknowledged">Supplier acknowledged on</Label>
              <Input
                id="po-acknowledged"
                type="date"
                max={todayDate()}
                value={acknowledgedOn}
                onChange={(e) => setAcknowledgedOn(e.target.value)}
              />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="po-delivery-address">Delivery address</Label>
            <Textarea
              id="po-delivery-address"
              maxLength={2000}
              value={deliveryAddress}
              onChange={(e) => setDeliveryAddress(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="po-terms">Purchase terms</Label>
            <Textarea
              id="po-terms"
              disabled={order.status !== "draft" || order.approval_state === "pending"}
              maxLength={4000}
              value={terms}
              onChange={(e) => setTerms(e.target.value)}
            />
          </div>
        </fieldset>
        <DialogFooter>
          <Button variant="outline" disabled={mutation.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={mutation.isPending} onClick={() => mutation.mutate()}>
            {mutation.isPending ? "Saving…" : "Save details"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
