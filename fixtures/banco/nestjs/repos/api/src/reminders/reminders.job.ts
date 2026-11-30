import { Inject, Injectable } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { AppointmentsRepository } from "../appointments/appointments.repository";
import { PatientsService } from "../patients/patients.service";
import { REMINDER_SENDER, type ReminderSender } from "./reminder-sender";

@Injectable()
export class RemindersJob {
  constructor(
    private readonly appointments: AppointmentsRepository,
    private readonly patients: PatientsService,
    @Inject(REMINDER_SENDER) private readonly sender: ReminderSender,
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_8AM)
  async sendDailyReminders(): Promise<void> {
    const from = new Date();
    const to = new Date(from.getTime() + 24 * 60 * 60 * 1000);
    const due = await this.appointments.findDueBetween(from, to);
    for (const appointment of due) {
      const patient = await this.patients.get(appointment.patientId);
      await this.sender.remind(patient.email, appointment.startsAt);
    }
  }
}
