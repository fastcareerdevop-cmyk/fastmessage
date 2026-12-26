-- Tables for a new, empty MariaDB database. Keep in step with schema.prisma.

CREATE TABLE `users` (
    `id` VARCHAR(191) NOT NULL,
    `firstName` VARCHAR(191) NOT NULL,
    `lastName` VARCHAR(191) NOT NULL,
    `email` VARCHAR(191) NOT NULL,
    `password` VARCHAR(191) NOT NULL,
    `role` VARCHAR(191) NOT NULL DEFAULT 'admin',
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `courses` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `description` TEXT,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `students` (
    `id` VARCHAR(191) NOT NULL,
    `registrationId` VARCHAR(191) NOT NULL,
    `fullName` VARCHAR(191) NOT NULL,
    `email` VARCHAR(191),
    `emailNormalized` VARCHAR(191),
    `mobile` VARCHAR(191),
    `mobileNormalized` VARCHAR(191),
    `city` VARCHAR(191),
    `state` VARCHAR(191),
    `courseId` VARCHAR(191),
    `enrollmentStatus` VARCHAR(191) NOT NULL DEFAULT 'Pending',
    `attempt` VARCHAR(191) NOT NULL DEFAULT '1st Attempt',
    `sourceCategory` VARCHAR(191) NOT NULL DEFAULT 'registered_student',
    `isCustomer` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `orders` (
    `id` VARCHAR(191) NOT NULL,
    `orderNumber` VARCHAR(191) NOT NULL,
    `studentId` VARCHAR(191) NOT NULL,
    `courseId` VARCHAR(191),
    `amount` DOUBLE NOT NULL DEFAULT 0,
    `status` VARCHAR(191) NOT NULL DEFAULT 'Completed',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `enrollments` (
    `id` VARCHAR(191) NOT NULL,
    `studentId` VARCHAR(191) NOT NULL,
    `courseId` VARCHAR(191),
    `orderId` VARCHAR(191),
    `status` VARCHAR(191) NOT NULL DEFAULT 'Enrolled',
    `enrolledAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `lecture_bookings` (
    `id` VARCHAR(191) NOT NULL,
    `studentId` VARCHAR(191) NOT NULL,
    `courseId` VARCHAR(191),
    `lectureTitle` VARCHAR(191) NOT NULL DEFAULT 'Live Batch Orientation',
    `bookingStatus` VARCHAR(191) NOT NULL DEFAULT 'Booked',
    `bookedAt` DATETIME(3),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `student_attempts` (
    `id` VARCHAR(191) NOT NULL,
    `studentId` VARCHAR(191) NOT NULL,
    `courseId` VARCHAR(191),
    `attemptLabel` VARCHAR(191) NOT NULL,
    `examCycle` VARCHAR(191),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `job_candidates` (
    `id` VARCHAR(191) NOT NULL,
    `studentId` VARCHAR(191),
    `fullName` VARCHAR(191) NOT NULL,
    `email` VARCHAR(191),
    `emailNormalized` VARCHAR(191),
    `mobile` VARCHAR(191),
    `mobileNormalized` VARCHAR(191),
    `city` VARCHAR(191),
    `courseName` VARCHAR(191),
    `attempt` VARCHAR(191),
    `status` VARCHAR(191) NOT NULL DEFAULT 'Applied',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `inquiries` (
    `id` VARCHAR(191) NOT NULL,
    `studentId` VARCHAR(191),
    `fullName` VARCHAR(191) NOT NULL,
    `email` VARCHAR(191),
    `emailNormalized` VARCHAR(191),
    `mobile` VARCHAR(191),
    `mobileNormalized` VARCHAR(191),
    `city` VARCHAR(191),
    `courseInterest` VARCHAR(191),
    `attempt` VARCHAR(191),
    `source` VARCHAR(191) NOT NULL DEFAULT 'Website',
    `status` VARCHAR(191) NOT NULL DEFAULT 'New',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `custom_audience_contacts` (
    `id` VARCHAR(191) NOT NULL,
    `listName` VARCHAR(191) NOT NULL DEFAULT 'Default Custom List',
    `studentId` VARCHAR(191),
    `fullName` VARCHAR(191) NOT NULL,
    `email` VARCHAR(191),
    `emailNormalized` VARCHAR(191),
    `mobile` VARCHAR(191),
    `mobileNormalized` VARCHAR(191),
    `city` VARCHAR(191),
    `courseName` VARCHAR(191),
    `attempt` VARCHAR(191),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `message_templates` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `channel` VARCHAR(191) NOT NULL,
    `category` VARCHAR(191) NOT NULL DEFAULT 'General',
    `subject` TEXT,
    `messageBody` LONGTEXT NOT NULL,
    `htmlBody` LONGTEXT,
    `attachments` JSON,
    `providerTemplateId` VARCHAR(191),
    `whatsappTemplateName` VARCHAR(191),
    `whatsappLanguage` VARCHAR(191) DEFAULT 'en',
    `status` VARCHAR(191) NOT NULL DEFAULT 'Approved',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `campaigns` (
    `id` VARCHAR(191) NOT NULL,
    `campaignName` VARCHAR(191) NOT NULL,
    `channel` VARCHAR(191) NOT NULL,
    `templateId` VARCHAR(191),
    `audienceSource` JSON NOT NULL,
    `filterCriteria` JSON NOT NULL,
    `selectionMode` VARCHAR(191) NOT NULL DEFAULT 'all_filtered',
    `selectedContactKeys` JSON,
    `excludedContactKeys` JSON,
    `totalRecipients` INTEGER NOT NULL DEFAULT 0,
    `sentCount` INTEGER NOT NULL DEFAULT 0,
    `deliveredCount` INTEGER NOT NULL DEFAULT 0,
    `failedCount` INTEGER NOT NULL DEFAULT 0,
    `pendingCount` INTEGER NOT NULL DEFAULT 0,
    `campaignStatus` VARCHAR(191) NOT NULL DEFAULT 'Draft',
    `scheduledAt` DATETIME(3),
    `startedAt` DATETIME(3),
    `completedAt` DATETIME(3),
    `createdById` VARCHAR(191),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `campaign_recipients` (
    `id` VARCHAR(191) NOT NULL,
    `campaignId` VARCHAR(191) NOT NULL,
    `contactKey` VARCHAR(191) NOT NULL,
    `studentId` VARCHAR(191),
    `studentName` VARCHAR(191) NOT NULL,
    `email` VARCHAR(191),
    `mobile` VARCHAR(191),
    `course` VARCHAR(191),
    `city` VARCHAR(191),
    `registrationId` VARCHAR(191),
    `orderId` VARCHAR(191),
    `enrollmentStatus` VARCHAR(191),
    `messageSubject` TEXT,
    `messageContent` LONGTEXT NOT NULL,
    `deliveryStatus` VARCHAR(191) NOT NULL DEFAULT 'pending',
    `providerMessageId` VARCHAR(191),
    `errorMessage` TEXT,
    `retryCount` INTEGER NOT NULL DEFAULT 0,
    `sentAt` DATETIME(3),
    `deliveredAt` DATETIME(3),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `campaign_logs` (
    `id` VARCHAR(191) NOT NULL,
    `campaignId` VARCHAR(191) NOT NULL,
    `recipientId` VARCHAR(191),
    `eventType` VARCHAR(191) NOT NULL,
    `response` JSON,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `recipient_preferences` (
    `id` VARCHAR(191) NOT NULL,
    `studentId` VARCHAR(191),
    `contactKey` VARCHAR(191) NOT NULL,
    `whatsappConsent` BOOLEAN NOT NULL DEFAULT true,
    `emailConsent` BOOLEAN NOT NULL DEFAULT true,
    `whatsappOptOut` BOOLEAN NOT NULL DEFAULT false,
    `emailOptOut` BOOLEAN NOT NULL DEFAULT false,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `communication_settings` (
    `id` VARCHAR(191) NOT NULL DEFAULT 'default',
    `whatsappBusinessAccountId` VARCHAR(191),
    `whatsappPhoneNumberId` VARCHAR(191),
    `whatsappAccessTokenEnc` TEXT,
    `whatsappApiVersion` VARCHAR(191) NOT NULL DEFAULT 'v21.0',
    `whatsappProvider` VARCHAR(191) NOT NULL DEFAULT 'cloud_api',
    `whatsappWebhookUrl` TEXT,
    `whatsappWebhookVerifyToken` TEXT,
    `whatsappRateLimitPerSec` INTEGER NOT NULL DEFAULT 10,
    `smtpHost` VARCHAR(191),
    `smtpPort` INTEGER NOT NULL DEFAULT 587,
    `smtpSecure` BOOLEAN NOT NULL DEFAULT false,
    `smtpUsername` VARCHAR(191),
    `smtpPasswordEnc` TEXT,
    `senderName` VARCHAR(191) NOT NULL DEFAULT 'FAST India',
    `senderEmail` VARCHAR(191),
    `emailRateLimitPerSec` INTEGER NOT NULL DEFAULT 10,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE UNIQUE INDEX `users_email_key` ON `users`(`email`);

CREATE UNIQUE INDEX `courses_name_key` ON `courses`(`name`);

CREATE UNIQUE INDEX `courses_code_key` ON `courses`(`code`);

CREATE UNIQUE INDEX `students_registrationId_key` ON `students`(`registrationId`);

CREATE INDEX `students_fullName_idx` ON `students`(`fullName`);

CREATE INDEX `students_emailNormalized_idx` ON `students`(`emailNormalized`);

CREATE INDEX `students_mobileNormalized_idx` ON `students`(`mobileNormalized`);

CREATE INDEX `students_city_idx` ON `students`(`city`);

CREATE INDEX `students_courseId_idx` ON `students`(`courseId`);

CREATE INDEX `students_enrollmentStatus_idx` ON `students`(`enrollmentStatus`);

CREATE INDEX `students_attempt_idx` ON `students`(`attempt`);

CREATE INDEX `students_sourceCategory_idx` ON `students`(`sourceCategory`);

CREATE UNIQUE INDEX `orders_orderNumber_key` ON `orders`(`orderNumber`);

CREATE INDEX `orders_studentId_idx` ON `orders`(`studentId`);

CREATE INDEX `orders_courseId_idx` ON `orders`(`courseId`);

CREATE INDEX `orders_createdAt_idx` ON `orders`(`createdAt`);

CREATE INDEX `enrollments_studentId_idx` ON `enrollments`(`studentId`);

CREATE INDEX `enrollments_status_idx` ON `enrollments`(`status`);

CREATE INDEX `lecture_bookings_studentId_idx` ON `lecture_bookings`(`studentId`);

CREATE INDEX `lecture_bookings_bookingStatus_idx` ON `lecture_bookings`(`bookingStatus`);

CREATE INDEX `student_attempts_studentId_idx` ON `student_attempts`(`studentId`);

CREATE INDEX `student_attempts_attemptLabel_idx` ON `student_attempts`(`attemptLabel`);

CREATE INDEX `job_candidates_studentId_idx` ON `job_candidates`(`studentId`);

CREATE INDEX `job_candidates_emailNormalized_idx` ON `job_candidates`(`emailNormalized`);

CREATE INDEX `job_candidates_mobileNormalized_idx` ON `job_candidates`(`mobileNormalized`);

CREATE INDEX `job_candidates_city_idx` ON `job_candidates`(`city`);

CREATE INDEX `inquiries_studentId_idx` ON `inquiries`(`studentId`);

CREATE INDEX `inquiries_emailNormalized_idx` ON `inquiries`(`emailNormalized`);

CREATE INDEX `inquiries_mobileNormalized_idx` ON `inquiries`(`mobileNormalized`);

CREATE INDEX `custom_audience_contacts_studentId_idx` ON `custom_audience_contacts`(`studentId`);

CREATE INDEX `custom_audience_contacts_emailNormalized_idx` ON `custom_audience_contacts`(`emailNormalized`);

CREATE INDEX `custom_audience_contacts_mobileNormalized_idx` ON `custom_audience_contacts`(`mobileNormalized`);

CREATE INDEX `custom_audience_contacts_listName_idx` ON `custom_audience_contacts`(`listName`);

CREATE INDEX `message_templates_channel_idx` ON `message_templates`(`channel`);

CREATE INDEX `message_templates_status_idx` ON `message_templates`(`status`);

CREATE INDEX `campaigns_channel_idx` ON `campaigns`(`channel`);

CREATE INDEX `campaigns_campaignStatus_idx` ON `campaigns`(`campaignStatus`);

CREATE INDEX `campaigns_createdAt_idx` ON `campaigns`(`createdAt`);

CREATE INDEX `campaign_recipients_campaignId_idx` ON `campaign_recipients`(`campaignId`);

CREATE INDEX `campaign_recipients_deliveryStatus_idx` ON `campaign_recipients`(`deliveryStatus`);

CREATE INDEX `campaign_recipients_providerMessageId_idx` ON `campaign_recipients`(`providerMessageId`);

CREATE UNIQUE INDEX `campaign_recipients_campaignId_contactKey_key` ON `campaign_recipients`(`campaignId`, `contactKey`);

CREATE INDEX `campaign_logs_campaignId_idx` ON `campaign_logs`(`campaignId`);

CREATE INDEX `campaign_logs_recipientId_idx` ON `campaign_logs`(`recipientId`);

CREATE INDEX `campaign_logs_createdAt_idx` ON `campaign_logs`(`createdAt`);

CREATE UNIQUE INDEX `recipient_preferences_studentId_key` ON `recipient_preferences`(`studentId`);

CREATE UNIQUE INDEX `recipient_preferences_contactKey_key` ON `recipient_preferences`(`contactKey`);

ALTER TABLE `students` ADD CONSTRAINT `students_courseId_fkey` FOREIGN KEY (`courseId`) REFERENCES `courses`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `orders` ADD CONSTRAINT `orders_studentId_fkey` FOREIGN KEY (`studentId`) REFERENCES `students`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `orders` ADD CONSTRAINT `orders_courseId_fkey` FOREIGN KEY (`courseId`) REFERENCES `courses`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `enrollments` ADD CONSTRAINT `enrollments_studentId_fkey` FOREIGN KEY (`studentId`) REFERENCES `students`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `enrollments` ADD CONSTRAINT `enrollments_courseId_fkey` FOREIGN KEY (`courseId`) REFERENCES `courses`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `enrollments` ADD CONSTRAINT `enrollments_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `orders`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `lecture_bookings` ADD CONSTRAINT `lecture_bookings_studentId_fkey` FOREIGN KEY (`studentId`) REFERENCES `students`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `lecture_bookings` ADD CONSTRAINT `lecture_bookings_courseId_fkey` FOREIGN KEY (`courseId`) REFERENCES `courses`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `student_attempts` ADD CONSTRAINT `student_attempts_studentId_fkey` FOREIGN KEY (`studentId`) REFERENCES `students`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `student_attempts` ADD CONSTRAINT `student_attempts_courseId_fkey` FOREIGN KEY (`courseId`) REFERENCES `courses`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `job_candidates` ADD CONSTRAINT `job_candidates_studentId_fkey` FOREIGN KEY (`studentId`) REFERENCES `students`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `inquiries` ADD CONSTRAINT `inquiries_studentId_fkey` FOREIGN KEY (`studentId`) REFERENCES `students`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `custom_audience_contacts` ADD CONSTRAINT `custom_audience_contacts_studentId_fkey` FOREIGN KEY (`studentId`) REFERENCES `students`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `campaigns` ADD CONSTRAINT `campaigns_templateId_fkey` FOREIGN KEY (`templateId`) REFERENCES `message_templates`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `campaigns` ADD CONSTRAINT `campaigns_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `campaign_recipients` ADD CONSTRAINT `campaign_recipients_campaignId_fkey` FOREIGN KEY (`campaignId`) REFERENCES `campaigns`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `campaign_logs` ADD CONSTRAINT `campaign_logs_campaignId_fkey` FOREIGN KEY (`campaignId`) REFERENCES `campaigns`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `campaign_logs` ADD CONSTRAINT `campaign_logs_recipientId_fkey` FOREIGN KEY (`recipientId`) REFERENCES `campaign_recipients`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `recipient_preferences` ADD CONSTRAINT `recipient_preferences_studentId_fkey` FOREIGN KEY (`studentId`) REFERENCES `students`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE `app_kv` (
    `key` VARCHAR(191) NOT NULL,
    `value` LONGTEXT NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
