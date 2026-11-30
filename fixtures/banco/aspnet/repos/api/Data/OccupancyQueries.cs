using Dapper;
using Npgsql;

namespace Acme.Bookings.Data;

public record RoomOccupancy(int RoomId, int Hours);

public class OccupancyQueries
{
    private readonly string _connectionString;

    public OccupancyQueries(IConfiguration configuration)
    {
        _connectionString = configuration.GetConnectionString("Bookings")!;
    }

    public async Task<int> HoursBooked(int roomId, DateOnly day)
    {
        await using var conn = new NpgsqlConnection(_connectionString);
        return await conn.ExecuteScalarAsync<int>(
            "SELECT COALESCE(SUM(hours), 0) FROM bookings WHERE room_id = @roomId AND day = @day", new { roomId, day });
    }

    public async Task<IEnumerable<RoomOccupancy>> DailyOccupancy(DateOnly day)
    {
        await using var conn = new NpgsqlConnection(_connectionString);
        return await conn.QueryAsync<RoomOccupancy>(
            "SELECT room_id AS RoomId, SUM(hours) AS Hours FROM bookings WHERE day = @day GROUP BY room_id", new { day });
    }

    public async Task<IEnumerable<int>> StartingSoon(DateOnly day)
    {
        await using var conn = new NpgsqlConnection(_connectionString);
        return await conn.QueryAsync<int>("SELECT id FROM bookings WHERE day = @day AND reminded = FALSE", new { day });
    }

    public async Task MarkReminded(int bookingId)
    {
        await using var conn = new NpgsqlConnection(_connectionString);
        await conn.ExecuteAsync("UPDATE bookings SET reminded = TRUE WHERE id = @bookingId", new { bookingId });
    }
}
