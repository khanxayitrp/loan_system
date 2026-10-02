import { Request, Response, NextFunction } from 'express';
import customerCibService from '../services/customer-cib.service';
import { BadRequestError, NotFoundError } from '../utils/errors';

export class CustomerCibController {
  /**
   * GET /api/v1/customers/:customerId/cib/active
   * Retrieve active (non-expired) CIB profile
   */
  public async getActiveProfile(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const customerId = parseInt(req.params.customerId, 10);
      if (!customerId || isNaN(customerId)) {
        throw new BadRequestError('Invalid customer ID');
      }

      const result = await customerCibService.getActiveProfile(customerId);
      if (!result) {
        res.status(200).json({
          success: true,
          message: 'No active CIB profile found for this customer',
          data: null
        });
        return;
      }

      res.status(200).json({
        success: true,
        message: 'Active CIB profile retrieved successfully',
        data: result
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/customers/:customerId/cib/latest
   * Retrieve latest CIB profile (whether expired or not)
   */
  public async getLatestProfile(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const customerId = parseInt(req.params.customerId, 10);
      if (!customerId || isNaN(customerId)) {
        throw new BadRequestError('Invalid customer ID');
      }

      const result = await customerCibService.getLatestProfile(customerId);
      if (!result) {
        res.status(200).json({
          success: true,
          message: 'No CIB profile found for this customer',
          data: null
        });
        return;
      }

      res.status(200).json({
        success: true,
        message: 'Latest CIB profile retrieved successfully',
        data: result
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/customers/:customerId/cib/history
   * Retrieve historical CIB profiles
   */
  public async getProfileHistory(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const customerId = parseInt(req.params.customerId, 10);
      if (!customerId || isNaN(customerId)) {
        throw new BadRequestError('Invalid customer ID');
      }

      const history = await customerCibService.getProfileHistory(customerId);
      res.status(200).json({
        success: true,
        message: 'Customer CIB history retrieved successfully',
        data: history
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/customers/:customerId/cib
   * Save or update customer CIB profile & debts
   */
  public async saveOrUpdateCib(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const customerId = parseInt(req.params.customerId, 10);
      if (!customerId || isNaN(customerId)) {
        throw new BadRequestError('Invalid customer ID');
      }

      const userId = (req as any).userPayload?.userId || (req as any).userPayload?.user_id || 1;
      const { checkedBy, reportFileUrl, cibStatus, validityDays, debts, forceNewSnapshot } = req.body;

      if (!debts || !Array.isArray(debts)) {
        throw new BadRequestError('debts must be an array of debt items');
      }

      const result = await customerCibService.saveOrUpdateCustomerCib({
        customerId,
        checkedBy: checkedBy || userId,
        reportFileUrl,
        cibStatus,
        validityDays,
        debts,
        forceNewSnapshot: Boolean(forceNewSnapshot)
      });

      res.status(200).json({
        success: true,
        message: forceNewSnapshot
          ? 'New CIB profile snapshot created successfully'
          : 'Customer CIB profile and debts updated successfully',
        data: result
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/customers/:customerId/cib/upload-pdf
   * Upload CIB PDF report, parse via AI, and immediately save/update customer CIB
   */
  public async uploadAndParseCibPdf(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const customerId = parseInt(req.params.customerId, 10);
      if (!customerId || isNaN(customerId)) {
        throw new BadRequestError('Invalid customer ID');
      }

      const file = req.file;
      if (!file) {
        throw new BadRequestError('No PDF file uploaded');
      }

      if (file.mimetype !== 'application/pdf') {
        throw new BadRequestError('Uploaded file must be a PDF document');
      }

      const userId = (req as any).userPayload?.userId || (req as any).userPayload?.user_id || 1;
      const forceNewSnapshot = req.body?.forceNewSnapshot === 'true' || req.body?.forceNewSnapshot === true;
      const fileUrl = req.body?.fileUrl || `/uploads/cib/${file.filename || 'report.pdf'}`;

      const result = await customerCibService.parseAndSaveCib(
        customerId,
        file.buffer,
        fileUrl,
        userId,
        forceNewSnapshot
      );

      res.status(200).json({
        success: true,
        message: 'CIB PDF parsed and customer profile updated successfully',
        data: result
      });
    } catch (error) {
      next(error);
    }
  }
}

export const customerCibController = new CustomerCibController();
export default customerCibController;
