import mongoose from 'mongoose';
import Contact from '../models/Contact.js';
import Company from '../models/Company.js';
import { AppError } from '../utils/appError.js';
import { ROLES } from '../utils/roles.js';

const inaccessibleContact = () => new AppError(404, 'CONTACT_NOT_FOUND', 'Contact not found or unavailable');

export function createTrackingDemoService({ ContactModel = Contact, CompanyModel = Company } = {}) {
  return Object.freeze({
    async resolveContactCompany(auth, contactId) {
      const companyScope = {
        $expr: { $eq: ['$_id', '$$contactCompanyId'] },
        isArchived: false,
      };
      if (auth.role === ROLES.SALES_REPRESENTATIVE) {
        companyScope.assignedTo = new mongoose.Types.ObjectId(auth.userId);
      }
      const [contact] = await ContactModel.aggregate([
        { $match: { _id: new mongoose.Types.ObjectId(contactId) } },
        {
          $lookup: {
            from: CompanyModel.collection.name,
            let: { contactCompanyId: '$companyId' },
            pipeline: [
              { $match: companyScope },
              { $project: { _id: 1 } },
            ],
            as: '_authorizedCompany',
          },
        },
        { $match: { '_authorizedCompany.0': { $exists: true } } },
        {
          $project: {
            email: 1,
            companyId: { $arrayElemAt: ['$_authorizedCompany._id', 0] },
          },
        },
        { $limit: 1 },
      ]).exec();

      if (!contact) throw inaccessibleContact();
      if (typeof contact.email !== 'string' || !contact.email.trim()) {
        throw new AppError(400, 'DEMO_CONTACT_EMAIL_REQUIRED', 'Select a contact with an email address');
      }
      return { companyId: String(contact.companyId) };
    },
  });
}
