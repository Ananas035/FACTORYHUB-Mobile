export type Language = 'ar' | 'en';
export type AutoLockTimeout = 0 | 1 | 5 | 15 | 30;
export const AUTO_LOCK_OPTIONS: AutoLockTimeout[] = [0, 1, 5, 15, 30];

export type SequenceName = 'customer' | 'invoice' | 'return' | 'payment' | 'check';
export const SEQUENCE_NAMES: SequenceName[] = ['customer', 'invoice', 'return', 'payment', 'check'];

export type PaymentMethod = 'CASH' | 'CHECK';
export type CheckStatus = 'UNDER_COLLECTION' | 'COLLECTED';
export type AccountTransactionType = 'INVOICE' | 'RETURN' | 'PAYMENT';
export type InventoryTransactionType = 'ADD' | 'ADJUSTMENT' | 'SALE' | 'RETURN';

export interface OwnerAccount {
  id: number;
  name: string;
  email: string;
  phone: string;
  pinEnabled: boolean;
  biometricEnabled: boolean;
  recoveryRotatedAt: number;
  recoveryAvailable: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface SessionInfo {
  createdAt: number;
  expiresAt: number;
  lastActiveAt: number;
  locked: boolean;
}

export type AuthState = 'setup' | 'login' | 'locked' | 'unlocked';

export interface AuthSnapshot {
  state: AuthState;
  owner: OwnerAccount | null;
  session: SessionInfo | null;
}

export interface SetupInput {
  name: string;
  email: string;
  phone: string;
  password: string;
  pin?: string | null;
  biometricEnabled?: boolean;
  /** Deprecated: stored for compatibility; the app locks after a genuine exit and fresh launch. */
  autoLockTimeout?: AutoLockTimeout;
}

export interface SequenceConfig {
  name: SequenceName;
  prefix: string;
  nextValue: number;
  padding: number;
  nextCode: string;
}

export interface Customer {
  id: number;
  code: string;
  name: string;
  showroomName: string;
  mobile: string;
  address: string;
  isArchived: boolean;
  archivedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface CustomerInput {
  name: string;
  showroomName: string;
  mobile: string;
  address: string;
}

export interface CustomerListItem extends Customer {
  balanceMinor: number;
  invoicedMinor: number;
  returnedMinor: number;
  paidMinor: number;
  invoiceCount: number;
  returnCount: number;
  paymentCount: number;
  soldPieces: number;
  returnedPieces: number;
  netPieces: number;
}

export interface Product {
  id: number;
  modelCode: number;
  modelName: string;
  priceMinor: number;
  stockPieces: number;
  colors: string[];
  imageAttachmentId: number | null;
  isArchived: boolean;
  archivedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface ProductInventorySummary extends Product {
  totalAddedPieces: number;
  totalAdjustedOutPieces: number;
  totalSoldPieces: number;
  totalReturnedPieces: number;
}

export interface ProductInput {
  modelName: string;
  modelCode: number;
  priceMinor: number;
  stockPieces: number;
  colors: string[];
  image?: import('./images').ImageInput | null;
  removeImage?: boolean;
}

export interface FactoryProfile {
  factoryName: string;
  managerName: string;
  phone: string;
  address: string;
  email: string;
  logoAttachmentId: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface FactoryProfileInput {
  factoryName: string;
  managerName: string;
  phone: string;
  address: string;
  email: string;
  logo?: import('./images').ImageInput | null;
  removeLogo?: boolean;
}

export interface InventoryMovement {
  id: number;
  productId: number;
  productModelCode: number;
  productName: string;
  transactionType: InventoryTransactionType;
  quantity: number;
  direction: 1 | -1;
  previousStock: number;
  currentStock: number;
  referenceType: string | null;
  referenceId: number | null;
  referenceNumber: string | null;
  notes: string;
  businessDate: string;
  createdAt: number;
}

export interface InvoiceItem {
  id: number;
  invoiceId: number;
  productId: number;
  modelCode: number;
  modelName: string;
  quantity: number;
  unitPriceMinor: number;
  totalMinor: number;
  sortOrder: number;
}

export interface Invoice {
  id: number;
  invoiceNumber: string;
  customerId: number;
  customerCode: string;
  customerName: string;
  customerShowroom: string;
  businessDate: string;
  invoiceTotalMinor: number;
  notes: string;
  createdAt: number;
  items: InvoiceItem[];
}

export interface InvoiceListItem {
  id: number;
  invoiceNumber: string;
  customerId: number;
  customerName: string;
  customerShowroom: string;
  businessDate: string;
  invoiceTotalMinor: number;
  totalPieces: number;
  createdAt: number;
}

export interface CreateInvoiceInput {
  customerId: number;
  items: { productId: number; quantity: number }[];
  notes?: string;
}

export interface ReturnItem {
  id: number;
  returnId: number;
  invoiceItemId: number;
  invoiceId: number;
  invoiceNumber: string;
  productId: number;
  modelCode: number;
  modelName: string;
  quantity: number;
  unitPriceMinor: number;
  totalMinor: number;
  sortOrder: number;
}

export interface ReturnDocument {
  id: number;
  returnNumber: string;
  customerId: number;
  customerCode: string;
  customerName: string;
  customerShowroom: string;
  businessDate: string;
  returnTotalMinor: number;
  notes: string;
  createdAt: number;
  items: ReturnItem[];
}

export interface ReturnListItem {
  id: number;
  returnNumber: string;
  customerId: number;
  customerName: string;
  customerShowroom: string;
  businessDate: string;
  returnTotalMinor: number;
  totalPieces: number;
  createdAt: number;
}

export interface ReturnableInvoiceItem {
  invoiceItemId: number;
  invoiceId: number;
  invoiceNumber: string;
  invoiceDate: string;
  productId: number;
  modelCode: number;
  modelName: string;
  purchasedQty: number;
  returnedQty: number;
  returnableQty: number;
  unitPriceMinor: number;
}

export interface CreateReturnInput {
  customerId: number;
  items: { invoiceItemId: number; quantity: number }[];
  notes?: string;
}

export interface Payment {
  id: number;
  paymentNumber: string;
  customerId: number;
  customerCode: string;
  customerName: string;
  customerShowroom: string;
  amountMinor: number;
  paymentMethod: PaymentMethod;
  checkId: number | null;
  notes: string;
  businessDate: string;
  createdAt: number;
}

export interface CheckRecord {
  id: number;
  checkNumber: string;
  customerId: number;
  customerCode: string;
  customerName: string;
  customerShowroom: string;
  amountMinor: number;
  bankName: string;
  issuerName: string;
  collectionDate: string;
  status: CheckStatus;
  collectedAt: number | null;
  paymentId: number | null;
  paymentNumber: string | null;
  notes: string;
  businessDate: string;
  createdAt: number;
}

export interface AccountTransaction {
  id: number;
  customerId: number;
  transactionType: AccountTransactionType;
  amountMinor: number;
  referenceId: number;
  referenceNumber: string;
  paymentMethod: PaymentMethod | null;
  notes: string;
  businessDate: string;
  createdAt: number;
}

export interface StatementTransaction {
  id: number;
  businessDate: string;
  type: AccountTransactionType | 'CHECK_PAYMENT';
  typeLabelKey: string;
  referenceId: number | null;
  referenceNumber: string;
  descriptionKey: string;
  description: string;
  quantity: number | null;
  debitMinor: number;
  creditMinor: number;
  balanceMinor: number;
  paymentMethod: PaymentMethod | null;
}

export interface StatementReport {
  customer: Customer;
  months: number | null;
  fromDate: string;
  toDate: string;
  generatedAt: number;
  openingBalanceMinor: number;
  closingBalanceMinor: number;
  salesTotalMinor: number;
  returnsTotalMinor: number;
  paymentsTotalMinor: number;
  transactions: StatementTransaction[];
}

export interface DashboardWeekDay {
  date: string;
  weekdayIndex: number;
  amountMinor: number;
  invoiceCount: number;
}

export interface MonthlySalesSummary {
  monthStart: string;
  monthEnd: string;
  invoicesTotalMinor: number;
  returnsTotalMinor: number;
  netSalesMinor: number;
}

export interface DashboardData {
  generatedAt: number;
  customersCount: number;
  customersThisMonth: number;
  invoicesCount: number;
  invoicesThisMonthCount: number;
  invoicesTotalMinor: number;
  invoicesThisMonthTotalMinor: number;
  returnsCount: number;
  returnsThisMonthCount: number;
  returnsTotalMinor: number;
  returnsThisMonthTotalMinor: number;
  netSalesThisMonthMinor: number;
  inventoryPieces: number;
  inventoryModels: number;
  lowStockCount: number;
  outOfStockCount: number;
  weekStartDate: string;
  weekEndDate: string;
  weekDays: DashboardWeekDay[];
  weekTotalMinor: number;
  recentInvoices: InvoiceListItem[];
  recentCustomers: CustomerListItem[];
}

export interface AuditEntry {
  id: number;
  action: string;
  entityType: string | null;
  entityId: string | null;
  details: string | null;
  createdAt: number;
}
