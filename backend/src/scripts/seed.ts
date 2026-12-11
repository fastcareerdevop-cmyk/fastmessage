import bcrypt from 'bcrypt';
import { initDatabase, closeDatabase } from '../config/db.js';
import { normalizeEmail, normalizeMobile } from '../utils/validators.js';

export async function seedDatabase(prismaInput?: any) {
  const prisma = prismaInput || (await initDatabase());

  // 1. Admin User
  const adminEmail = 'admin@fastcareers.in';
  const existingAdmin = await prisma.user.findUnique({ where: { email: adminEmail } });
  let adminUser = existingAdmin;
  if (!existingAdmin) {
    const hash = await bcrypt.hash('Admin@123', 10);
    adminUser = await prisma.user.create({
      data: {
        firstName: 'FAST',
        lastName: 'Admin',
        email: adminEmail,
        password: hash,
        role: 'admin',
      },
    });
  }

  // 2. Courses
  const courseSpecs = [
    { name: 'CA Foundation', code: 'CA-FND', description: 'Chartered Accountancy Foundation Level' },
    { name: 'CA Inter', code: 'CA-INT', description: 'Chartered Accountancy Intermediate Level' },
    { name: 'CA Final', code: 'CA-FIN', description: 'Chartered Accountancy Final Level' },
    { name: 'CMA', code: 'CMA', description: 'Cost and Management Accountancy' },
    { name: 'CS', code: 'CS', description: 'Company Secretary' },
  ];

  const courseMap = new Map<string, string>();
  for (const c of courseSpecs) {
    const row = await prisma.course.upsert({
      where: { name: c.name },
      update: {},
      create: c,
    });
    courseMap.set(c.name, row.id);
  }

  const existingStudents = await prisma.student.count();
  if (existingStudents === 0) {
    const firstNames = [
      'Rahul', 'Aarav', 'Priya', 'Sneha', 'Rohan', 'Ananya', 'Vikram', 'Neha',
      'Karan', 'Pooja', 'Siddharth', 'Divya', 'Aditya', 'Meera', 'Arjun',
      'Kavya', 'Nikhil', 'Riya', 'Manish', 'Simran', 'Harsh', 'Tanvi', 'Gaurav',
      'Nandini', 'Varun',
    ];
    const lastNames = [
      'Sharma', 'Verma', 'Patel', 'Gupta', 'Joshi', 'Mehta', 'Singh', 'Agarwal',
      'jain', 'Mishra', 'Tiwari', 'Choudhary', 'Desai', 'Kulkarni', 'Nair',
    ];
    const cities = [
      'Indore', 'Mumbai', 'Delhi', 'Jaipur', 'Pune', 'Ahmedabad', 'Bengaluru',
      'Kolkata', 'Bhopal', 'Surat',
    ];
    const courses = ['CA Foundation', 'CA Inter', 'CA Final', 'CMA', 'CS'];
    const enrollmentStatuses = ['Enrolled', 'Not Enrolled', 'Pending'];
    const attempts = [
      '1st Attempt',
      '2nd Attempt',
      '3rd Attempt',
      '4th Attempt',
      'Multiple Attempts',
    ];

    const now = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;

    // Seed 75 realistic students (spans 2 pages at 50/page)
    // Ensure Rahul Sharma in Indore, CA Inter, Enrolled, 1st Attempt, Booked, recent order exists!
    const specialRows = [
      {
        fullName: 'Rahul Sharma',
        email: 'rahul.sharma@example.com',
        mobile: '9826011001',
        city: 'Indore',
        course: 'CA Inter',
        enrollmentStatus: 'Enrolled',
        attempt: '1st Attempt',
        booked: true,
        daysAgo: 5,
        sourceCategory: 'enrolled_student',
        isCustomer: true,
      },
      {
        fullName: 'Rahul Verma',
        email: 'rahul.verma@example.com',
        mobile: '9826011002',
        city: 'Indore',
        course: 'CA Inter',
        enrollmentStatus: 'Enrolled',
        attempt: '1st Attempt',
        booked: true,
        daysAgo: 12,
        sourceCategory: 'enrolled_student',
        isCustomer: true,
      },
      {
        fullName: 'Priya Patel',
        email: 'priya.patel@example.com',
        mobile: '', // Test empty mobile edge case
        city: 'Ahmedabad',
        course: 'CA Final',
        enrollmentStatus: 'Enrolled',
        attempt: '2nd Attempt',
        booked: true,
        daysAgo: 2,
        sourceCategory: 'enrolled_student',
        isCustomer: true,
      },
      {
        fullName: 'Vikram Joshi',
        email: 'invalid-email-format', // Test invalid email edge case
        mobile: '9826011004',
        city: 'Jaipur',
        course: 'CMA',
        enrollmentStatus: 'Pending',
        attempt: '1st Attempt',
        booked: false,
        daysAgo: 0,
        sourceCategory: 'registered_student',
        isCustomer: false,
      },
      {
        fullName: 'Neha Agarwal',
        email: 'neha.agarwal@example.com',
        mobile: '9826011005',
        city: 'Mumbai',
        course: 'CA Inter',
        enrollmentStatus: 'Not Enrolled',
        attempt: '3rd Attempt',
        booked: false,
        daysAgo: 45,
        sourceCategory: 'registered_student',
        isCustomer: false,
      },
    ];

    const createdStudents: any[] = [];

    for (let i = 0; i < 75; i++) {
      const sp = specialRows[i];
      const fName = firstNames[i % firstNames.length];
      const lNameRaw = lastNames[i % lastNames.length];
      const lName = lNameRaw.charAt(0).toUpperCase() + lNameRaw.slice(1);

      const fullName = sp ? sp.fullName : `${fName} ${lName}`;
      const email = sp
        ? sp.email
        : `${fName.toLowerCase()}.${lName.toLowerCase()}.${i + 1}@example.com`;
      const mobile = sp
        ? sp.mobile
        : i % 19 === 0
          ? ''
          : `98${String(10000000 + i * 1379).slice(0, 8)}`;
      const city = sp ? sp.city : cities[i % cities.length];
      const courseName = sp ? sp.course : courses[i % courses.length];
      const enrollmentStatus = sp
        ? sp.enrollmentStatus
        : enrollmentStatuses[i % enrollmentStatuses.length];
      const attempt = sp ? sp.attempt : attempts[i % attempts.length];
      const booked = sp ? sp.booked : i % 2 === 0;
      const daysAgo = sp
        ? sp.daysAgo
        : [0, 3, 6, 14, 25, 42, 75, 110][i % 8];
      const sourceCategory = sp
        ? sp.sourceCategory
        : enrollmentStatus === 'Enrolled'
          ? 'enrolled_student'
          : 'registered_student';
      const isCustomer = sp ? sp.isCustomer : enrollmentStatus === 'Enrolled';

      const regId = `FAST-2026-${String(1001 + i)}`;
      const courseId = courseMap.get(courseName)!;
      const createdDate = new Date(now - daysAgo * dayMs);

      const student = await prisma.student.create({
        data: {
          registrationId: regId,
          fullName,
          email: email || null,
          emailNormalized: normalizeEmail(email) || null,
          mobile: mobile || null,
          mobileNormalized: normalizeMobile(mobile) || null,
          city,
          state: city === 'Indore' || city === 'Bhopal' ? 'Madhya Pradesh' : 'India',
          courseId,
          enrollmentStatus,
          attempt,
          sourceCategory,
          isCustomer,
          createdAt: createdDate,
        },
      });
      createdStudents.push({ student, booked, daysAgo, courseId, courseName });

      // Create Order (for most students, using realistic dates)
      if (i % 7 !== 6) {
        const orderNumber = `ORD-${202600 + i}`;
        const order = await prisma.order.create({
          data: {
            orderNumber,
            studentId: student.id,
            courseId,
            amount: courseName === 'CA Final' ? 18500 : courseName === 'CA Inter' ? 14500 : 9500,
            status: enrollmentStatus === 'Enrolled' ? 'Paid' : 'Pending',
            createdAt: createdDate,
          },
        });

        await prisma.enrollment.create({
          data: {
            studentId: student.id,
            courseId,
            orderId: order.id,
            status: enrollmentStatus,
            enrolledAt: createdDate,
            createdAt: createdDate,
          },
        });
      }

      // Create Lecture Booking
      await prisma.lectureBooking.create({
        data: {
          studentId: student.id,
          courseId,
          lectureTitle: `${courseName} Masterclass Batch`,
          bookingStatus: booked ? 'Booked' : 'Not Booked',
          bookedAt: booked ? createdDate : null,
          createdAt: createdDate,
        },
      });

      // Create Student Attempt
      await prisma.studentAttempt.create({
        data: {
          studentId: student.id,
          courseId,
          attemptLabel: attempt,
          examCycle: 'May 2027',
          createdAt: createdDate,
        },
      });
    }

    // Opt-out preference example for one student to test eligibility checks
    if (createdStudents[10]) {
      const s10 = createdStudents[10].student;
      await prisma.recipientPreference.create({
        data: {
          studentId: s10.id,
          contactKey: `student:${s10.id}`,
          whatsappConsent: false,
          emailConsent: true,
          whatsappOptOut: true,
          emailOptOut: false,
        },
      });
    }

    // Job Candidates (including overlap with first 3 students for deduplication testing!)
    for (let j = 0; j < 8; j++) {
      const overlap = j < 3 ? createdStudents[j].student : null;
      const fullName = overlap ? overlap.fullName : `Candidate ${j + 1} Kapoor`;
      const email = overlap ? overlap.email : `candidate.${j + 1}@example.com`;
      const mobile = overlap ? overlap.mobile : `975501200${j}`;
      await prisma.jobCandidate.create({
        data: {
          studentId: overlap ? overlap.id : null,
          fullName,
          email,
          emailNormalized: normalizeEmail(email) || null,
          mobile,
          mobileNormalized: normalizeMobile(mobile) || null,
          city: overlap ? overlap.city : cities[j % cities.length],
          courseName: overlap ? createdStudents[j].courseName : 'CA Final',
          attempt: overlap ? overlap.attempt : '1st Attempt',
          status: 'Shortlisted',
        },
      });
    }

    // New Inquiries (including 2 overlapping with students + 5 fresh inquiries)
    for (let k = 0; k < 7; k++) {
      const overlap = k < 2 ? createdStudents[k + 3].student : null;
      const fullName = overlap ? overlap.fullName : `Inquiry Lead ${k + 1}`;
      const email = overlap ? overlap.email : `inquiry.${k + 1}@example.com`;
      const mobile = overlap ? overlap.mobile : `998101300${k}`;
      await prisma.inquiry.create({
        data: {
          studentId: overlap ? overlap.id : null,
          fullName,
          email,
          emailNormalized: normalizeEmail(email) || null,
          mobile,
          mobileNormalized: normalizeMobile(mobile) || null,
          city: overlap ? overlap.city : 'Indore',
          courseInterest: overlap ? createdStudents[k + 3].courseName : 'CA Inter',
          attempt: overlap ? overlap.attempt : '1st Attempt',
          source: 'Website Form',
          status: 'New',
        },
      });
    }

    // Custom Audience Contacts (1 overlap + 4 standalone)
    for (let m = 0; m < 5; m++) {
      const overlap = m === 0 ? createdStudents[0].student : null;
      const fullName = overlap ? overlap.fullName : `VIP Webinar Contact ${m + 1}`;
      const email = overlap ? overlap.email : `vip.contact.${m + 1}@example.com`;
      const mobile = overlap ? overlap.mobile : `989301400${m}`;
      await prisma.customAudienceContact.create({
        data: {
          listName: 'Webinar Leads 2026',
          studentId: overlap ? overlap.id : null,
          fullName,
          email,
          emailNormalized: normalizeEmail(email) || null,
          mobile,
          mobileNormalized: normalizeMobile(mobile) || null,
          city: overlap ? overlap.city : 'Delhi',
          courseName: overlap ? createdStudents[0].courseName : 'CA Foundation',
          attempt: overlap ? overlap.attempt : '1st Attempt',
        },
      });
    }
  }

  // 3. Message Templates
  const existingTemplates = await prisma.messageTemplate.count();
  if (existingTemplates === 0) {
    await prisma.messageTemplate.createMany({
      data: [
        {
          name: 'CA Batch Enrollment Confirmation',
          channel: 'whatsapp',
          category: 'Transactional',
          messageBody:
            'Hello {{student_name}},\n\nYour {{course}} enrollment details (Reg ID: {{registration_id}}, Order: {{order_id}}) have been updated. Status: {{enrollment_status}}.\n\nThank you,\nFAST India',
          providerTemplateId: 'fast_enrollment_update_v1',
          whatsappTemplateName: 'fast_enrollment_update_v1',
          whatsappLanguage: 'en',
          status: 'Approved',
        },
        {
          name: 'Live Lecture Booking Reminder',
          channel: 'whatsapp',
          category: 'Reminder',
          messageBody:
            'Hi {{student_name}}, your live lecture slot for {{course}} in {{city}} is coming up! Registered mobile: {{mobile}}.\n\nTeam FAST India',
          providerTemplateId: 'fast_lecture_reminder_v1',
          whatsappTemplateName: 'fast_lecture_reminder_v1',
          whatsappLanguage: 'en',
          status: 'Approved',
        },
        {
          name: 'Exam Attempt Revision Bootcamp',
          channel: 'whatsapp',
          category: 'Promotional',
          messageBody:
            'Dear {{student_name}}, join our {{course}} revision bootcamp tailored for {{city}} students. Reply YES to reserve your seat.\n\nFAST India',
          providerTemplateId: 'fast_revision_bootcamp_v1',
          whatsappTemplateName: 'fast_revision_bootcamp_v1',
          whatsappLanguage: 'en',
          status: 'Approved',
        },
        {
          name: 'Welcome & Course Portal Access',
          channel: 'email',
          category: 'Onboarding',
          subject: 'Welcome to FAST India — {{course}} Enrollment ({{registration_id}})',
          messageBody:
            'Hello {{student_name}},\n\nYour {{course}} enrollment details have been updated.\n\nRegistration ID: {{registration_id}}\nOrder ID: {{order_id}}\nStatus: {{enrollment_status}}\nCity: {{city}}\n\nThank you,\nFAST India',
          htmlBody:
            '<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;"><h2 style="color:#4338ca;margin-top:0;">Welcome to FAST India</h2><p>Hello <strong>{{student_name}}</strong>,</p><p>Your <strong>{{course}}</strong> enrollment details have been updated.</p><table style="width:100%;border-collapse:collapse;margin:16px 0;"><tr><td style="padding:8px;border:1px solid #e2e8f0;">Registration ID</td><td style="padding:8px;border:1px solid #e2e8f0;">{{registration_id}}</td></tr><tr><td style="padding:8px;border:1px solid #e2e8f0;">Order ID</td><td style="padding:8px;border:1px solid #e2e8f0;">{{order_id}}</td></tr><tr><td style="padding:8px;border:1px solid #e2e8f0;">Status</td><td style="padding:8px;border:1px solid #e2e8f0;">{{enrollment_status}}</td></tr></table><p>Thank you,<br/><strong>FAST India</strong></p></div>',
          status: 'Active',
        },
        {
          name: 'CA Inter Mock Test & Mentorship Invite',
          channel: 'email',
          category: 'Academic',
          subject: '{{student_name}}, Your {{course}} Mock Test Schedule is Ready',
          messageBody:
            'Dear {{student_name}},\n\nWe have scheduled the {{course}} Mock Test series for students in {{city}}.\nRegistered Email: {{email}}\n\nBest regards,\nFAST Academic Team',
          htmlBody:
            '<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;"><h2 style="color:#4338ca;">{{course}} Mock Test Series</h2><p>Dear <strong>{{student_name}}</strong>,</p><p>Your mock test schedule for <strong>{{city}}</strong> is now available.</p><p>Best regards,<br/>FAST Academic Team</p></div>',
          status: 'Active',
        },
      ],
    });
  }

  // 4. Sample Historical Campaign (so Dashboard & History aren't empty on first visit)
  const existingCampaigns = await prisma.campaign.count();
  if (existingCampaigns === 0 && adminUser) {
    const waTemplate = await prisma.messageTemplate.findFirst({ where: { channel: 'whatsapp' } });
    const emailTemplate = await prisma.messageTemplate.findFirst({ where: { channel: 'email' } });

    if (waTemplate) {
      await prisma.campaign.create({
        data: {
          campaignName: 'CA Inter Indore Orientation Alert',
          channel: 'whatsapp',
          templateId: waTemplate.id,
          audienceSource: ['enrolled_student'],
          filterCriteria: {
            course: 'CA Inter',
            enrollment: 'Enrolled',
            orderDate: 'Last 30 Days',
            lectureBooking: 'Booked',
            city: 'Indore',
          },
          selectionMode: 'all_filtered',
          totalRecipients: 12,
          sentCount: 12,
          deliveredCount: 11,
          failedCount: 1,
          pendingCount: 0,
          campaignStatus: 'Completed with Errors',
          startedAt: new Date(Date.now() - 86400000 * 2),
          completedAt: new Date(Date.now() - 86400000 * 2 + 60000),
          createdById: adminUser.id,
        },
      });
    }

    if (emailTemplate) {
      await prisma.campaign.create({
        data: {
          campaignName: 'May 2027 Portal Onboarding',
          channel: 'email',
          templateId: emailTemplate.id,
          audienceSource: ['all_students'],
          filterCriteria: {
            course: 'All Courses',
            enrollment: 'Enrolled',
          },
          selectionMode: 'all_filtered',
          totalRecipients: 25,
          sentCount: 25,
          deliveredCount: 25,
          failedCount: 0,
          pendingCount: 0,
          campaignStatus: 'Completed',
          startedAt: new Date(Date.now() - 86400000),
          completedAt: new Date(Date.now() - 86400000 + 45000),
          createdById: adminUser.id,
        },
      });
    }
  }

  return { adminEmail };
}

// Run when invoked directly via CLI
const isDirect = process.argv[1]?.includes('seed');
if (isDirect) {
  seedDatabase()
    .then((info) => {
      console.log('Seed completed successfully:', info);
      return closeDatabase();
    })
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    });
}
