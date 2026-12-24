import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { INVOICE_FILTERS } from '@nova/shared';
import { CurrentActor, Roles, type CompanyActor } from '../auth/decorators';
import { pageQuery } from '../common/page';
import { ZodPipe } from '../common/zod.pipe';
import { day, month, positive, writer } from './finance.controller';
import { FinanceGuard } from './finance.guard';
import { InvoicesService } from './invoices.service';
import { SuppliersService } from './suppliers.service';

const supplierSchema = z.object({
  name: z.string().trim().min(2).max(160).regex(/[\p{L}\p{N}]/u),
  taxNumber: z.string().regex(/^\d{9}$/).nullish(),
  phone: z.string().trim().max(40).nullish(),
});
const taxId = z.string().trim().max(80);
const invoiceSchema = z.object({
  supplierId: z.uuid(),
  supplierNumber: z.string().trim().min(1).max(60).regex(/[\p{L}\p{N}]/u),
  date: day,
  dueDate: day,
  memo: z.string().trim().min(2).max(200),
  taxId: taxId.nullish(),
  opening: z.boolean().optional(),
  amount: positive.optional(),
  lines: z.array(z.object({ accountId: z.uuid(), amount: positive, memo: z.string().trim().max(300).nullish() })).max(100),
  sure: z.boolean().optional(),
});
const invoicePatch = z.object({ dueDate: day.optional(), taxId: taxId.nullish() });
const search = z.string().max(80).optional();
const range = z.object({ from: month, to: month }).refine((r) => r.from <= r.to, { message: 'The first month is after the last' });

/** Suppliers and their invoices. Paying them goes through payments, so the approver sees every one. */
@Controller('finance')
@UseGuards(FinanceGuard)
@Roles('FINANCE', 'GM')
export class SuppliersController {
  constructor(
    private readonly suppliers: SuppliersService,
    private readonly invoices: InvoicesService,
  ) {}

  @Get('suppliers')
  list(@CurrentActor() a: CompanyActor, @Query(new ZodPipe(z.object({ q: search, active: z.stringbool().optional(), ...pageQuery }))) q: { q?: string; active?: boolean; limit?: number; cursor?: string }) {
    return this.suppliers.list(a, q);
  }

  @Get('suppliers/summary')
  summary(@CurrentActor() a: CompanyActor) {
    return this.suppliers.summary(a);
  }

  @Get('suppliers/:id')
  get(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.suppliers.get(a, id);
  }

  @Get('suppliers/:id/statement')
  statement(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Query(new ZodPipe(range)) q: { from: string; to: string }) {
    return this.suppliers.statement(a, id, q);
  }

  @Post('suppliers')
  add(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(supplierSchema)) b: z.infer<typeof supplierSchema>) {
    return this.suppliers.add(writer(a), b);
  }

  @Patch('suppliers/:id')
  change(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(supplierSchema.partial().extend({ active: z.boolean().optional() }))) b: Partial<z.infer<typeof supplierSchema>> & { active?: boolean }) {
    return this.suppliers.change(writer(a), id, b);
  }

  @Get('invoices')
  listInvoices(
    @CurrentActor() a: CompanyActor,
    @Query(new ZodPipe(z.object({ filter: z.enum(INVOICE_FILTERS).optional(), supplierId: z.uuid().optional(), q: search, ...pageQuery })))
    q: { filter?: (typeof INVOICE_FILTERS)[number]; supplierId?: string; q?: string; limit?: number; cursor?: string },
  ) {
    return this.invoices.list(a, q);
  }

  @Get('invoices/:id')
  invoice(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.invoices.get(a, id);
  }

  @Post('invoices')
  addInvoice(@CurrentActor() a: CompanyActor, @Body(new ZodPipe(invoiceSchema)) b: z.infer<typeof invoiceSchema>) {
    return this.invoices.add(writer(a), b);
  }

  @Patch('invoices/:id')
  changeInvoice(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(invoicePatch)) b: z.infer<typeof invoicePatch>) {
    return this.invoices.change(writer(a), id, b);
  }

  @Post('invoices/:id/void')
  voidInvoice(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(z.object({ reason: z.string().trim().min(3).max(300) }))) b: { reason: string }) {
    return this.invoices.void(writer(a), id, b.reason);
  }

  /** Use money already paid ahead on this invoice, or take it off again. Nothing leaves the company, so nobody approves it. */
  @Post('invoices/:id/settle')
  settle(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(z.object({ paymentId: z.uuid(), amount: positive }))) b: { paymentId: string; amount: number }) {
    return this.invoices.settle(writer(a), id, b);
  }

  @Post('invoices/:id/unsettle')
  unsettle(@CurrentActor() a: CompanyActor, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(z.object({ paymentId: z.uuid() }))) b: { paymentId: string }) {
    return this.invoices.unsettle(writer(a), id, b.paymentId);
  }
}
