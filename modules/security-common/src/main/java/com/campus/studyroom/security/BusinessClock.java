package com.campus.studyroom.security;

import java.sql.*;
import java.time.*;
import javax.sql.DataSource;
import org.springframework.jdbc.core.JdbcTemplate;

/** Classroom clock. Authentication, device grants and delivery leases use wall time. */
public final class BusinessClock extends Clock {
  private final DataSource source;
  private final JdbcTemplate jdbc;
  private final ZoneId zone;
  private final ThreadLocal<Instant> pinned = new ThreadLocal<>();

  public BusinessClock(DataSource source, ZoneId zone) {
    this.source = source;
    this.jdbc = new JdbcTemplate(source);
    this.zone = zone;
  }

  public static Instant wall(Clock clock) {
    return clock instanceof BusinessClock ? Instant.now() : clock.instant();
  }

  public ZoneId getZone() { return zone; }
  public Clock withZone(ZoneId zone) { return new BusinessClock(source, zone); }

  private Instant courseTime() {
    Timestamp at = jdbc.queryForObject("select business_time from session.business_context", Timestamp.class);
    return at == null ? null : at.toInstant();
  }

  public boolean inRound() { return pinned.get()!=null || courseTime()!=null; }

  public Instant instant() {
    Instant at = pinned.get();
    if (at == null) at = courseTime();
    return at == null ? Instant.now() : at;
  }

  public interface Hold extends AutoCloseable {
    void close();
  }

  // This connection owns only the shared advisory lock, never a business row.
  // Business transactions (including outbox commits) run independently.
  public static Hold hold(Clock clock) {
    if (!(clock instanceof BusinessClock c) || c.pinned.get()!=null || c.courseTime()==null)
      return () -> {};
    try {
      Connection connection = c.source.getConnection();
      try {
        connection.setAutoCommit(false);
        try (Statement st = connection.createStatement()) {
          st.execute("select pg_advisory_xact_lock_shared(80722026)");
          try (ResultSet row = st.executeQuery("select business_time from session.business_context")) {
            row.next();
            c.pinned.set(row.getTimestamp(1).toInstant());
          }
        }
        return () -> {
          c.pinned.remove();
          try (connection) { connection.rollback(); }
          catch (SQLException e) { throw new IllegalStateException(e); }
        };
      } catch (SQLException | RuntimeException e) {
        connection.close();
        throw e;
      }
    } catch (SQLException e) {
      throw new IllegalStateException(e);
    }
  }
}
