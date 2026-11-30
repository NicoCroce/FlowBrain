import { Column, Entity, PrimaryGeneratedColumn } from "typeorm";

@Entity("appointments")
export class Appointment {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: "patient_id" })
  patientId!: number;

  @Column({ name: "starts_at", type: "timestamptz" })
  startsAt!: Date;

  @Column({ name: "needs_call", default: false })
  needsCall!: boolean;
}
