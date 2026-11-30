import { Inject } from "@nestjs/common";
import { CommandHandler, ICommandHandler } from "@nestjs/cqrs";
import { PatientsService } from "../patients/patients.service";
import { REMINDER_SENDER, type ReminderSender } from "../reminders/reminder-sender";
import { AppointmentsRepository } from "./appointments.repository";

export class BookAppointmentCommand {
  constructor(
    public readonly patientId: number,
    public readonly startsAt: Date,
  ) {}
}

@CommandHandler(BookAppointmentCommand)
export class BookAppointmentHandler implements ICommandHandler<BookAppointmentCommand> {
  constructor(
    private readonly appointments: AppointmentsRepository,
    private readonly patients: PatientsService,
    @Inject(REMINDER_SENDER) private readonly reminders: ReminderSender,
  ) {}

  async execute(command: BookAppointmentCommand): Promise<{ id: number; needsCall: boolean }> {
    const patient = await this.patients.get(command.patientId);
    const id = await this.appointments.create(command.patientId, command.startsAt);
    await this.appointments.touch(id, "booked");
    try {
      await this.reminders.confirm(patient.email, command.startsAt);
      return { id, needsCall: false };
    } catch {
      // Si la confirmación no sale, el turno queda marcado para que recepción llame al paciente.
      await this.appointments.markForCall(id);
      return { id, needsCall: true };
    }
  }
}
