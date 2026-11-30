import { Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { DataSource, Repository } from "typeorm";
import { AuditedRepository } from "../common/audited.repository";
import { Appointment } from "./appointment.entity";

@Injectable()
export class AppointmentsRepository extends AuditedRepository {
  constructor(
    dataSource: DataSource,
    @InjectRepository(Appointment) private readonly appointments: Repository<Appointment>,
  ) {
    super(dataSource);
  }

  findForPatient(patientId: number): Promise<Appointment[]> {
    return this.appointments.find({ where: { patientId } });
  }

  async create(patientId: number, startsAt: Date): Promise<number> {
    const result = await this.appointments.insert({ patientId, startsAt });
    return result.identifiers[0].id;
  }

  findDueBetween(from: Date, to: Date): Promise<Appointment[]> {
    return this.appointments
      .createQueryBuilder("a")
      .select(["a.id", "a.patientId", "a.startsAt"])
      .where("a.startsAt BETWEEN :from AND :to", { from, to })
      .getMany();
  }

  async markForCall(id: number): Promise<void> {
    await this.appointments.update(id, { needsCall: true });
  }

  // Redefine archive de la base: borra el turno, no toca activity_log.
  override async archive(id: number): Promise<void> {
    await this.appointments.delete(id);
  }
}
