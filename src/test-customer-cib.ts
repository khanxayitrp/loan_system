/**
 * Customer CIB Service Test Suite
 * 
 * Verifies Customer-Centric CIB Profile and Debt Snapshot Architecture:
 * 1. Worst status severity calculation across multiple debts
 * 2. Creating initial customer CIB profile & debts
 * 3. Updating existing customer CIB profile without creating duplicates (No DB bloat)
 * 4. Active vs latest vs history queries
 * 5. Explicit new snapshot creation (forceNewSnapshot = true)
 */

import { db } from './models/init-models';
import customerCibService, { CustomerCibDebtItemDto } from './services/customer-cib.service';
import dotenv from 'dotenv';

dotenv.config();

let testCustomerId: number;
let createdProfileId: number;

async function setupTestData() {
  console.log('\n--- Setup Test Data ---');
  // Find or create a test customer
  let testCustomer = await db.customers.findOne({
    where: { phone: '8562099998888' }
  });

  if (!testCustomer) {
    testCustomer = await db.customers.create({
      first_name: 'TestCIB',
      last_name: 'User',
      phone: '8562099998888',
      gender: 'Male',
      date_of_birth: '1990-01-01',
      identity_number: 'CIB999999'
    });
  }

  testCustomerId = testCustomer.id;
  console.log(`Using Test Customer ID: ${testCustomerId}`);

  // Clean existing CIB test data for this customer to ensure deterministic test run
  const existingProfiles = await db.customer_cib_profiles.findAll({
    where: { customer_id: testCustomerId }
  });
  for (const prof of existingProfiles) {
    await db.customer_cib_debts.destroy({ where: { cib_profile_id: prof.id } });
    await prof.destroy();
  }
  console.log('Cleaned pre-existing test CIB data.');
}

async function testWorstStatusCalculation() {
  console.log('\n=== TEST 1: Worst Status Calculation ===');
  
  const debts1: CustomerCibDebtItemDto[] = [
    { institution_name: 'Bank A', history_status: 'no_delay' },
    { institution_name: 'Bank B', history_status: 'delay_30_days' },
    { institution_name: 'Bank C', history_status: 'no_delay' }
  ];
  const worst1 = customerCibService.calculateWorstStatus(debts1);
  console.log(`Test 1.1: Mixed no_delay & delay_30_days -> Result: ${worst1}`);
  if (worst1 !== 'delay_30_days') throw new Error(`Expected delay_30_days, got ${worst1}`);

  const debts2: CustomerCibDebtItemDto[] = [
    { institution_name: 'Bank A', history_status: 'no_delay' },
    { institution_name: 'Bank B', history_status: 'delay_90_days' },
    { institution_name: 'Bank C', history_status: 'delay_60_days' }
  ];
  const worst2 = customerCibService.calculateWorstStatus(debts2);
  console.log(`Test 1.2: Mixed up to delay_90_days -> Result: ${worst2}`);
  if (worst2 !== 'delay_90_days') throw new Error(`Expected delay_90_days, got ${worst2}`);

  const debts3: CustomerCibDebtItemDto[] = [
    { institution_name: 'Bank A', history_status: 'blacklist' },
    { institution_name: 'Bank B', history_status: 'no_delay' }
  ];
  const worst3 = customerCibService.calculateWorstStatus(debts3);
  console.log(`Test 1.3: Contains blacklist -> Result: ${worst3}`);
  if (worst3 !== 'blacklist') throw new Error(`Expected blacklist, got ${worst3}`);

  console.log('✅ TEST 1 PASSED: Worst status calculation is accurate.');
}

async function testInitialCibCreation() {
  console.log('\n=== TEST 2: Initial Customer CIB Creation ===');

  const initialDebts: CustomerCibDebtItemDto[] = [
    {
      institution_name: 'BCEL Bank',
      account_type: 'Personal Loan',
      history_status: 'no_delay',
      approved_amount: 20000000,
      outstanding_balance: 12000000
    },
    {
      institution_name: 'LDB Bank',
      account_type: 'Credit Card',
      history_status: 'delay_30_days',
      approved_amount: 10000000,
      outstanding_balance: 3500000
    }
  ];

  const result = await customerCibService.saveOrUpdateCustomerCib({
    customerId: testCustomerId,
    checkedBy: 1,
    reportFileUrl: '/uploads/cib/test_report_1.pdf',
    debts: initialDebts,
    forceNewSnapshot: false
  });

  createdProfileId = result.profile.id;
  console.log(`Created Profile ID: ${createdProfileId}`);
  console.log(`Profile Worst Status: ${result.summary.worstStatus}`);
  console.log(`Total Approved: ${result.summary.totalApprovedAmount}`);
  console.log(`Total Outstanding: ${result.summary.totalOutstandingBalance}`);
  console.log(`Debts Count: ${result.debts.length}`);

  if (result.summary.worstStatus !== 'delay_30_days') {
    throw new Error(`Expected worst status delay_30_days, got ${result.summary.worstStatus}`);
  }
  if (result.summary.totalApprovedAmount !== 30000000) {
    throw new Error(`Expected total approved 30,000,000, got ${result.summary.totalApprovedAmount}`);
  }
  if (result.summary.totalOutstandingBalance !== 15500000) {
    throw new Error(`Expected total outstanding 15,500,000, got ${result.summary.totalOutstandingBalance}`);
  }

  // Verify total profiles for this customer is exactly 1
  const count = await db.customer_cib_profiles.count({ where: { customer_id: testCustomerId } });
  if (count !== 1) throw new Error(`Expected exactly 1 profile, found ${count}`);

  console.log('✅ TEST 2 PASSED: Initial CIB Profile & Debts created successfully.');
}

async function testUpdateExistingCibWithoutDuplication() {
  console.log('\n=== TEST 3: Update Existing Customer CIB Without Duplication ===');

  // Customer paid off LDB Card and took a new loan at JDB Bank
  // Status improved to clean (no_delay)
  const updatedDebts: CustomerCibDebtItemDto[] = [
    {
      institution_name: 'BCEL Bank',
      account_type: 'Personal Loan',
      history_status: 'no_delay',
      approved_amount: 20000000,
      outstanding_balance: 8000000 // balance decreased
    },
    {
      institution_name: 'JDB Bank',
      account_type: 'Motorcycle Lease',
      history_status: 'no_delay',
      approved_amount: 15000000,
      outstanding_balance: 15000000
    }
  ];

  const result = await customerCibService.saveOrUpdateCustomerCib({
    customerId: testCustomerId,
    checkedBy: 2,
    reportFileUrl: '/uploads/cib/test_report_2_updated.pdf',
    debts: updatedDebts,
    forceNewSnapshot: false // <-- UPDATE IN PLACE (No duplication!)
  });

  console.log(`Profile ID after update: ${result.profile.id}`);
  console.log(`New Worst Status: ${result.summary.worstStatus}`);
  console.log(`New Total Outstanding: ${result.summary.totalOutstandingBalance}`);

  if (result.profile.id !== createdProfileId) {
    throw new Error(`Profile ID changed! Expected ${createdProfileId} to be updated, got ${result.profile.id}`);
  }

  if (result.summary.worstStatus !== 'no_delay') {
    throw new Error(`Expected worst status 'no_delay', got ${result.summary.worstStatus}`);
  }

  if (result.summary.totalOutstandingBalance !== 23000000) {
    throw new Error(`Expected total outstanding 23,000,000, got ${result.summary.totalOutstandingBalance}`);
  }

  // Verify total profiles for this customer is STILL exactly 1 (No Bloat!)
  const count = await db.customer_cib_profiles.count({ where: { customer_id: testCustomerId } });
  if (count !== 1) {
    throw new Error(`DB Bloat Detected! Expected 1 profile, found ${count}`);
  }

  console.log('✅ TEST 3 PASSED: Existing profile updated in-place with zero duplicate rows (Anti-Bloat verified).');
}

async function testGetActiveAndLatest() {
  console.log('\n=== TEST 4: Query Active & Latest Profile ===');

  const active = await customerCibService.getActiveProfile(testCustomerId);
  if (!active) throw new Error('Active profile not found');
  console.log(`Active Profile ID: ${active.profile.id}, Days Remaining: ${active.summary.daysRemaining}`);

  const latest = await customerCibService.getLatestProfile(testCustomerId);
  if (!latest) throw new Error('Latest profile not found');
  console.log(`Latest Profile ID: ${latest.profile.id}, Is Expired: ${latest.summary.isExpired}`);

  if (active.profile.id !== latest.profile.id) {
    throw new Error('Active and Latest profile IDs should match');
  }

  console.log('✅ TEST 4 PASSED: Active & Latest profile retrieval works.');
}

async function testForceNewSnapshot() {
  console.log('\n=== TEST 5: Explicit New Snapshot Creation (forceNewSnapshot = true) ===');

  const reAssessmentDebts: CustomerCibDebtItemDto[] = [
    {
      institution_name: 'BCEL Bank',
      account_type: 'Personal Loan',
      history_status: 'blacklist',
      approved_amount: 20000000,
      outstanding_balance: 20000000
    }
  ];

  const result = await customerCibService.saveOrUpdateCustomerCib({
    customerId: testCustomerId,
    checkedBy: 1,
    reportFileUrl: '/uploads/cib/annual_review.pdf',
    debts: reAssessmentDebts,
    forceNewSnapshot: true // <-- Explicit new snapshot for audit/periodic review
  });

  console.log(`Old Profile ID: ${createdProfileId}, New Snapshot Profile ID: ${result.profile.id}`);
  console.log(`Is Knockout: ${result.summary.isKnockout}`);

  if (result.profile.id === createdProfileId) {
    throw new Error('Expected new profile ID to be generated for explicit snapshot');
  }

  if (!result.summary.isKnockout) {
    throw new Error('Expected blacklist debt to trigger isKnockout = true');
  }

  const history = await customerCibService.getProfileHistory(testCustomerId);
  console.log(`Total Historical Profiles Count: ${history.length}`);
  if (history.length !== 2) {
    throw new Error(`Expected 2 historical profiles, got ${history.length}`);
  }

  console.log('✅ TEST 5 PASSED: Explicit snapshot creation and history retrieval verified.');
}

async function cleanupTestData() {
  console.log('\n--- Cleanup Test Data ---');
  const profiles = await db.customer_cib_profiles.findAll({ where: { customer_id: testCustomerId } });
  for (const prof of profiles) {
    await db.customer_cib_debts.destroy({ where: { cib_profile_id: prof.id } });
    await prof.destroy();
  }
  console.log('Test data cleaned up successfully.');
}

async function runAllTests() {
  try {
    await setupTestData();
    await testWorstStatusCalculation();
    await testInitialCibCreation();
    await testUpdateExistingCibWithoutDuplication();
    await testGetActiveAndLatest();
    await testForceNewSnapshot();
    await cleanupTestData();

    console.log('\n======================================================');
    console.log('🎉 ALL 5 CUSTOMER CIB TESTS PASSED WITH 100% SUCCESS!');
    console.log('======================================================\n');
    process.exit(0);
  } catch (error) {
    console.error('\n❌ TEST RUN FAILED:', error);
    process.exit(1);
  }
}

runAllTests();
