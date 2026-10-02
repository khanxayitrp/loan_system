import { db } from '../models/init-models';
import { logger } from '../utils/logger';
import { Op, Transaction } from 'sequelize';
import { logAudit } from '../utils/auditLogger';
import { parseCIBPDF } from '../utils/cibParser';

export type CibHistoryStatus = 'no_delay' | 'delay_30_days' | 'delay_60_days' | 'delay_90_days' | 'blacklist';

export const CIB_SEVERITY_WEIGHTS: Record<CibHistoryStatus, number> = {
  'no_delay': 1,
  'delay_30_days': 2,
  'delay_60_days': 3,
  'delay_90_days': 4,
  'blacklist': 5
};

export const CIB_STATUS_TO_MAX_DPD: Record<CibHistoryStatus, number> = {
  'no_delay': 0,
  'delay_30_days': 30,
  'delay_60_days': 60,
  'delay_90_days': 90,
  'blacklist': 91
};

export interface CustomerCibDebtItemDto {
  id?: number;
  institution_name: string;
  account_type?: string;
  history_status: CibHistoryStatus;
  approved_amount?: number;
  outstanding_balance?: number;
}

export interface SaveCustomerCibDto {
  customerId: number;
  checkedBy?: number;
  reportFileUrl?: string;
  cibStatus?: CibHistoryStatus;
  validityDays?: number; // Default: 90 days
  debts: CustomerCibDebtItemDto[];
  forceNewSnapshot?: boolean; // false = update existing active profile, true = create fresh profile snapshot
}

export interface CustomerCibProfileSummary {
  profile: any;
  debts: any[];
  summary: {
    totalDebtsCount: number;
    totalApprovedAmount: number;
    totalOutstandingBalance: number;
    worstStatus: CibHistoryStatus;
    isKnockout: boolean;
    maxDpdEstimate: number;
    isExpired: boolean;
    daysRemaining: number;
  };
}

class CustomerCibService {
  /**
   * Determine worst status from an array of debt items
   */
  public calculateWorstStatus(debts: CustomerCibDebtItemDto[], fallback: CibHistoryStatus = 'no_delay'): CibHistoryStatus {
    if (!debts || debts.length === 0) {
      return fallback;
    }

    let maxSeverity = 1;
    let worst: CibHistoryStatus = 'no_delay';

    for (const debt of debts) {
      const status = debt.history_status || 'no_delay';
      const severity = CIB_SEVERITY_WEIGHTS[status] || 1;
      if (severity > maxSeverity) {
        maxSeverity = severity;
        worst = status;
      }
    }

    return worst;
  }

  /**
   * Save or update customer CIB profile and child debts.
   * If customer already has a CIB profile and forceNewSnapshot is false,
   * updates the existing profile and syncs debts without duplicating records.
   */
  public async saveOrUpdateCustomerCib(
    data: SaveCustomerCibDto,
    externalTransaction?: Transaction
  ): Promise<CustomerCibProfileSummary> {
    const t = externalTransaction || (await db.sequelize.transaction());
    const shouldManageTransaction = !externalTransaction;

    try {
      const customerId = Number(data.customerId);
      if (!customerId || isNaN(customerId)) {
        throw new Error('Customer ID is required and must be a valid number');
      }

      // 1. Verify customer exists
      const customer = await db.customers.findByPk(customerId, { transaction: t });
      if (!customer) {
        throw new Error(`Customer with ID ${customerId} not found`);
      }

      const performedBy = data.checkedBy || 1;
      const validityDays = data.validityDays && data.validityDays > 0 ? data.validityDays : 90;
      const now = new Date();
      const validUntil = new Date(now.getTime() + validityDays * 24 * 60 * 60 * 1000);

      // 2. Calculate worst status from debt list
      const debtsInput = Array.isArray(data.debts) ? data.debts : [];
      const worstStatus = this.calculateWorstStatus(debtsInput, data.cibStatus || 'no_delay');

      // 3. Check if customer already has a CIB profile
      const latestProfile = await db.customer_cib_profiles.findOne({
        where: { customer_id: customerId },
        order: [['id', 'DESC']],
        transaction: t,
        lock: t.LOCK.UPDATE
      });

      let targetProfile: any;
      const processedDebts: any[] = [];

      if (latestProfile && !data.forceNewSnapshot) {
        // -------------------------------------------------------------
        // UPDATE EXISTING PROFILE (Prevent duplicate profiles / bloat)
        // -------------------------------------------------------------
        const oldProfileData = latestProfile.toJSON();
        const updatePayload: any = {
          cib_status: worstStatus,
          checked_by: performedBy,
          checked_at: now,
          valid_until: validUntil
        };

        if (data.reportFileUrl) {
          updatePayload.report_file_url = data.reportFileUrl;
        }

        await latestProfile.update(updatePayload, { transaction: t });
        targetProfile = latestProfile;

        await logAudit('customer_cib_profiles', latestProfile.id, 'UPDATE', oldProfileData, updatePayload, performedBy, t);

        // Synchronize child debts
        const existingDebts = await db.customer_cib_debts.findAll({
          where: { cib_profile_id: latestProfile.id },
          transaction: t
        });
        const existingDebtMap = new Map(existingDebts.map(d => [d.id, d]));
        const keptDebtIds: number[] = [];

        for (const debtItem of debtsInput) {
          const debtPayload = {
            cib_profile_id: latestProfile.id,
            institution_name: debtItem.institution_name || 'Unknown Institution',
            account_type: debtItem.account_type || undefined,
            history_status: debtItem.history_status || 'no_delay',
            approved_amount: Number(debtItem.approved_amount) || 0,
            outstanding_balance: Number(debtItem.outstanding_balance) || 0
          };

          if (debtItem.id && existingDebtMap.has(debtItem.id)) {
            // Update existing debt
            const existingDebt = existingDebtMap.get(debtItem.id)!;
            const oldDebtData = existingDebt.toJSON();
            await existingDebt.update(debtPayload, { transaction: t });
            keptDebtIds.push(existingDebt.id);
            processedDebts.push(existingDebt);
            await logAudit('customer_cib_debts', existingDebt.id, 'UPDATE', oldDebtData, debtPayload, performedBy, t);
          } else {
            // Create new debt under this profile
            const newDebt = await db.customer_cib_debts.create(debtPayload, { transaction: t });
            keptDebtIds.push(newDebt.id);
            processedDebts.push(newDebt);
            await logAudit('customer_cib_debts', newDebt.id, 'CREATE', null, debtPayload, performedBy, t);
          }
        }

        // Delete debts omitted from the update
        const debtsToDelete = existingDebts.filter(d => !keptDebtIds.includes(d.id));
        for (const toDelete of debtsToDelete) {
          await logAudit('customer_cib_debts', toDelete.id, 'DELETE', toDelete.toJSON(), null, performedBy, t);
          await toDelete.destroy({ transaction: t });
        }

      } else {
        // -------------------------------------------------------------
        // CREATE NEW PROFILE (First time or explicit new snapshot)
        // -------------------------------------------------------------
        const newProfilePayload = {
          customer_id: customerId,
          cib_status: worstStatus,
          report_file_url: data.reportFileUrl || undefined,
          checked_by: performedBy,
          checked_at: now,
          valid_until: validUntil
        };

        const createdProfile = await db.customer_cib_profiles.create(newProfilePayload, { transaction: t });
        targetProfile = createdProfile;

        await logAudit('customer_cib_profiles', createdProfile.id, 'CREATE', null, newProfilePayload, performedBy, t);

        for (const debtItem of debtsInput) {
          const debtPayload = {
            cib_profile_id: createdProfile.id,
            institution_name: debtItem.institution_name || 'Unknown Institution',
            account_type: debtItem.account_type || undefined,
            history_status: debtItem.history_status || 'no_delay',
            approved_amount: Number(debtItem.approved_amount) || 0,
            outstanding_balance: Number(debtItem.outstanding_balance) || 0
          };

          const createdDebt = await db.customer_cib_debts.create(debtPayload, { transaction: t });
          processedDebts.push(createdDebt);
          await logAudit('customer_cib_debts', createdDebt.id, 'CREATE', null, debtPayload, performedBy, t);
        }
      }

      if (shouldManageTransaction) {
        await t.commit();
      }

      return this.formatProfileSummary(targetProfile, processedDebts);
    } catch (error: any) {
      if (shouldManageTransaction && t && !(t as any).finished) {
        await t.rollback();
      }
      logger.error('❌ Error in CustomerCibService.saveOrUpdateCustomerCib:', error);
      throw error;
    }
  }

  /**
   * Retrieve active, non-expired CIB profile for a customer (valid_until >= NOW())
   */
  public async getActiveProfile(customerId: number): Promise<CustomerCibProfileSummary | null> {
    const now = new Date();
    const profile = await db.customer_cib_profiles.findOne({
      where: {
        customer_id: customerId,
        valid_until: { [Op.gte]: now }
      },
      order: [['checked_at', 'DESC'], ['id', 'DESC']],
      include: [
        {
          model: db.customer_cib_debts,
          as: 'customer_cib_debts'
        }
      ]
    });

    if (!profile) return null;
    const debts = (profile as any).customer_cib_debts || [];
    return this.formatProfileSummary(profile, debts);
  }

  /**
   * Retrieve latest CIB profile for a customer (whether expired or not)
   */
  public async getLatestProfile(customerId: number): Promise<CustomerCibProfileSummary | null> {
    const profile = await db.customer_cib_profiles.findOne({
      where: { customer_id: customerId },
      order: [['id', 'DESC']],
      include: [
        {
          model: db.customer_cib_debts,
          as: 'customer_cib_debts'
        }
      ]
    });

    if (!profile) return null;
    const debts = (profile as any).customer_cib_debts || [];
    return this.formatProfileSummary(profile, debts);
  }

  /**
   * Retrieve all historical CIB profiles for a customer
   */
  public async getProfileHistory(customerId: number): Promise<CustomerCibProfileSummary[]> {
    const profiles = await db.customer_cib_profiles.findAll({
      where: { customer_id: customerId },
      order: [['id', 'DESC']],
      include: [
        {
          model: db.customer_cib_debts,
          as: 'customer_cib_debts'
        }
      ]
    });

    return profiles.map(profile => {
      const debts = (profile as any).customer_cib_debts || [];
      return this.formatProfileSummary(profile, debts);
    });
  }

  /**
   * Retrieve profile by ID
   */
  public async getProfileById(profileId: number): Promise<CustomerCibProfileSummary | null> {
    const profile = await db.customer_cib_profiles.findByPk(profileId, {
      include: [
        {
          model: db.customer_cib_debts,
          as: 'customer_cib_debts'
        }
      ]
    });

    if (!profile) return null;
    const debts = (profile as any).customer_cib_debts || [];
    return this.formatProfileSummary(profile, debts);
  }

  /**
   * Parse PDF buffer using AI parser and immediately save or update customer CIB profile
   */
  public async parseAndSaveCib(
    customerId: number,
    pdfBuffer: Buffer,
    fileUrl: string,
    checkedBy: number,
    forceNewSnapshot: boolean = false
  ): Promise<CustomerCibProfileSummary> {
    const parsedData = await parseCIBPDF(pdfBuffer);

    const rawDetails = Array.isArray(parsedData.cib_details)
      ? parsedData.cib_details
      : (Array.isArray(parsedData.cibDetails) ? parsedData.cibDetails : []);

    const debts: CustomerCibDebtItemDto[] = rawDetails.map((d: any) => ({
      institution_name: d.institution_name || d.institutionName || 'Unknown Bank',
      account_type: d.account_type || d.accountType || null,
      history_status: d.history_status || d.historyStatus || 'no_delay',
      approved_amount: Number(d.approved_amount || d.approvedAmount) || 0,
      outstanding_balance: Number(d.outstanding_balance || d.outstandingBalance || d.actual_outstanding_balance) || 0
    }));

    return this.saveOrUpdateCustomerCib({
      customerId,
      checkedBy,
      reportFileUrl: fileUrl,
      cibStatus: parsedData.cib_status || 'no_delay',
      debts,
      forceNewSnapshot
    });
  }

  /**
   * Helper to format summary statistics for a profile and its debts
   */
  private formatProfileSummary(profile: any, debts: any[]): CustomerCibProfileSummary {
    let totalApproved = 0;
    let totalOutstanding = 0;
    let maxSeverity = 1;
    let worst: CibHistoryStatus = (profile.cib_status as CibHistoryStatus) || 'no_delay';

    for (const d of debts) {
      totalApproved += Number(d.approved_amount) || 0;
      totalOutstanding += Number(d.outstanding_balance) || 0;
      const status = (d.history_status as CibHistoryStatus) || 'no_delay';
      const severity = CIB_SEVERITY_WEIGHTS[status] || 1;
      if (severity > maxSeverity) {
        maxSeverity = severity;
        worst = status;
      }
    }

    const now = new Date();
    const validUntil = profile.valid_until ? new Date(profile.valid_until) : null;
    const isExpired = validUntil ? validUntil.getTime() < now.getTime() : true;
    const daysRemaining = validUntil
      ? Math.max(0, Math.ceil((validUntil.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)))
      : 0;

    const isKnockout = worst === 'delay_90_days' || worst === 'blacklist';
    const maxDpdEstimate = CIB_STATUS_TO_MAX_DPD[worst] || 0;

    return {
      profile: profile.toJSON ? profile.toJSON() : profile,
      debts: debts.map(d => (d.toJSON ? d.toJSON() : d)),
      summary: {
        totalDebtsCount: debts.length,
        totalApprovedAmount: totalApproved,
        totalOutstandingBalance: totalOutstanding,
        worstStatus: worst,
        isKnockout,
        maxDpdEstimate,
        isExpired,
        daysRemaining
      }
    };
  }
}

export const customerCibService = new CustomerCibService();
export default customerCibService;
