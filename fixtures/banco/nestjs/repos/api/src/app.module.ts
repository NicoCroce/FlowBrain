import { Module } from "@nestjs/common";
import { CqrsModule } from "@nestjs/cqrs";
import { ScheduleModule } from "@nestjs/schedule";
import { TypeOrmModule } from "@nestjs/typeorm";
import { AppointmentsController } from "./appointments/appointments.controller";
import { AppointmentsRepository } from "./appointments/appointments.repository";
import { Appointment } from "./appointments/appointment.entity";
import { BookAppointmentHandler } from "./appointments/book-appointment";
import { AuthGuard } from "./common/auth.guard";
import { Patient } from "./patients/patient.entity";
import { PatientsController } from "./patients/patients.controller";
import { PatientsService } from "./patients/patients.service";
import { EmailReminderSender } from "./reminders/email-reminder-sender";
import { REMINDER_SENDER } from "./reminders/reminder-sender";
import { RemindersJob } from "./reminders/reminders.job";

@Module({
  imports: [
    TypeOrmModule.forRoot({ type: "postgres", url: process.env.DATABASE_URL, entities: [Patient, Appointment] }),
    TypeOrmModule.forFeature([Patient, Appointment]),
    CqrsModule,
    ScheduleModule.forRoot(),
  ],
  controllers: [PatientsController, AppointmentsController],
  providers: [
    AuthGuard,
    PatientsService,
    AppointmentsRepository,
    BookAppointmentHandler,
    RemindersJob,
    // Solo el correo está registrado; SmsReminderSender existe pero no se inyecta en ningún lado.
    { provide: REMINDER_SENDER, useClass: EmailReminderSender },
  ],
})
export class AppModule {}
